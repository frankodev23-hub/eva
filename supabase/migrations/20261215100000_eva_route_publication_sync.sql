begin;
set local lock_timeout='2s';

create function private.eva_route_has_operations(c uuid,d date,s text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select from public.driver_delivery_results r where (r.company_id,r.delivery_day,r.sheet_id)=(c,d,s))
    or exists(select from private.eva_route_activity a where (a.company_id,a.day,a.sheet_id)=(c,d,s)
      and a.kind not in ('assigned','publication_updated'))
$$;

create function private.eva_protect_route_dispatch()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if (tg_op='DELETE' or (old.day,old.driver_id) is distinct from (new.day,new.driver_id)
      or (old.resource_id is not null and old.resource_id is distinct from new.resource_id))
    and (old.day<(now() at time zone 'America/New_York')::date or private.eva_route_has_operations(old.company_id,old.day,old.sheet_id))
  then raise exception 'La ruta tiene historial o actividad. Conserva esta hoja y publica una nueva para las paradas pendientes.'; end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;

create trigger eva_protect_route_dispatch before update or delete on private.eva_route_dispatch
for each row execute function private.eva_protect_route_dispatch();

create function private.eva_sync_route_publication()
returns trigger language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare prior jsonb; revised jsonb; publication private.eva_route_dispatch%rowtype; target record;
  old_day date; new_day date; sheet_key text; requested_label text; new_driver uuid;
  driver_changed boolean; stops_changed boolean; document_locations_valid boolean;
begin
  if tg_op='UPDATE' and old.sheets is not distinct from new.sheets and old.route_date is not distinct from new.route_date then
    return new;
  end if;
  for prior in select value from jsonb_array_elements(old.sheets) loop
    sheet_key:=prior->>'id';
    old_day:=coalesce(old.route_date,private.legacy_route_date(prior#>>'{header,date}'));
    select a.* into publication from private.eva_route_dispatch a
      where (a.company_id,a.day,a.sheet_id)=(old.company_id,old_day,sheet_key) for update;
    if not found then continue; end if;
    if tg_op='DELETE' then raise exception 'No se puede eliminar una hoja publicada.'; end if;
    select value into revised from jsonb_array_elements(new.sheets) where value->>'id'=sheet_key;
    if not found then raise exception 'No se puede quitar una hoja publicada de la carpeta.'; end if;
    new_day:=coalesce(new.route_date,private.legacy_route_date(revised#>>'{header,date}'));
    if (prior,new_day) is not distinct from (revised,old_day) then continue; end if;
    if new.company_id is distinct from old.company_id or not private.eva_dispatch_scope(old.company_id,jsonb_build_array(prior,revised)) then
      raise exception 'Hoja publicada fuera de tu alcance.' using errcode='42501';
    end if;
    driver_changed:=(prior#>>'{header,driver}') is distinct from (revised#>>'{header,driver}');
    stops_changed:=(prior->'rows') is distinct from (revised->'rows');
    new_driver:=publication.driver_id;
    if (driver_changed or new_day is distinct from old_day or stops_changed)
      and (old_day<(now() at time zone 'America/New_York')::date or private.eva_route_has_operations(old.company_id,old_day,sheet_key))
    then raise exception 'La ruta tiene historial o actividad. Conserva esta hoja y publica una nueva para las paradas pendientes.'; end if;
    if driver_changed or new_day is distinct from old_day or stops_changed then
      if new_day is null or new_day<(now() at time zone 'America/New_York')::date
        or not exists(select from jsonb_array_elements(revised->'rows') stop where stop->>'kind'='INVOICE') then
        raise exception 'La hoja publicada necesita una fecha vigente y al menos una factura.';
      end if;
      requested_label:=revised#>>'{header,driver}';
      select a.user_id,a.resource_id,a.route_label,p.locations into strict target
      from public.driver_route_assignments a
      join public.route_catalog r on (r.company_id,r.resource_id)=(a.company_id,a.resource_id)
      cross join lateral private.eva_employee_permissions(a.company_id,a.user_id) p
      where a.company_id=old.company_id and r.kind='driver' and r.resource_active
        and (case when driver_changed then a.route_label=requested_label else a.user_id=publication.driver_id and a.resource_id=publication.resource_id end)
        and private.eva_has_driver_role(a.company_id,a.user_id) and private.location_key(r.territory)=any(p.locations);
      select not exists(select from jsonb_array_elements(revised->'rows') stop
        where stop->>'kind' in ('INVOICE','CREDIT') and not exists(
          select from public.customers x
          where x.company_id=old.company_id and x.location_key=any(target.locations)
            and x.internal_id=coalesce(
              case when stop->>'kind'='INVOICE' then
                (select i.payload->>'customer_id' from eva_sync.invoices i
                 where (i.company_id,i.internal_id,i.payload->>'document_number')=(old.company_id,stop->>'invoiceId',stop->>'document'))
              else
                (select i.payload->>'customer_id' from eva_sync.credit_memos i
                 where (i.company_id,i.internal_id,i.payload->>'document_number')=(old.company_id,stop->>'invoiceId',stop->>'document')) end,
              (select h.document->>'customerId' from public.eva_transaction_archive h
               where (h.company_id,h.kind,h.record_id,h.document->>'number')=
                 (old.company_id,lower(stop->>'kind'),stop->>'invoiceId',stop->>'document')))
        )) into document_locations_valid;
      if not document_locations_valid then raise exception 'Las paradas deben pertenecer a las locaciones autorizadas del conductor.'; end if;
      new_driver:=target.user_id;
      update private.eva_route_dispatch a set day=new_day,driver_id=target.user_id,resource_id=target.resource_id,driver_label=target.route_label
        where (a.company_id,a.day,a.sheet_id)=(old.company_id,old_day,sheet_key);
    end if;
    insert into private.eva_route_activity(company_id,day,sheet_id,actor_id,driver_id,kind,details)
    values(old.company_id,new_day,sheet_key,auth.uid(),new_driver,
      'publication_updated',jsonb_build_object('previous_day',old_day,'previous_driver',publication.driver_id));
  end loop;
  if tg_op='DELETE' then return old; end if;
  return new;
exception when no_data_found or too_many_rows then
  raise exception 'Selecciona un conductor activo con una cuenta EVA vinculada y locaciones autorizadas.';
end $$;

create trigger eva_sync_route_publication after update or delete on public.billing_route_folders
for each row execute function private.eva_sync_route_publication();

revoke all on function private.eva_route_has_operations(uuid,date,text),private.eva_protect_route_dispatch(),
  private.eva_sync_route_publication() from public,anon,authenticated,service_role;
commit;
