begin;

create function private.can_sync_eva_netsuite(target_company uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.company_access(target_company) is not null
    and exists(select 1 from public.companies c where c.id=target_company and c.netsuite_account='5616726')
$$;
revoke all on function private.can_sync_eva_netsuite(uuid) from public,anon,authenticated;

create or replace function public.start_eva_transaction_archive(target_company uuid, full_history boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare new_id uuid := gen_random_uuid(); today date := (now() at time zone 'America/New_York')::date;
  first_day date; last_day date;
begin
  if not private.can_sync_eva_netsuite(target_company)
     or (full_history and private.company_access(target_company) not in ('owner','admin'))
  then raise exception using errcode='42501', message='Sin acceso a esta sincronización de NetSuite.'; end if;
  if full_history is false and not exists(select 1 from public.eva_transaction_archive_state s where s.company_id=target_company) then
    raise exception 'Importa primero el CSV histórico desde Configuración.';
  end if;
  first_day := case when full_history then date '2020-01-01' else today-1 end;
  last_day := case when full_history then today else today+7 end;
  delete from public.eva_transaction_archive_runs r where r.company_id=target_company and r.expires_at<=now();
  insert into public.eva_transaction_archive_runs as r values(target_company,new_id,auth.uid(),full_history,first_day,last_day,now()+interval '10 minutes')
  on conflict(company_id) do nothing;
  if not found then raise exception 'Ya hay una sincronización activa para esta empresa.'; end if;
  return jsonb_build_object('id',new_id,'from',first_day,'to',last_day);
end
$$;

create or replace function private.eva_archive_run(target_company uuid, target_run uuid)
returns public.eva_transaction_archive_runs language plpgsql security definer set search_path='' as $$
declare run public.eva_transaction_archive_runs;
begin
  if not private.can_sync_eva_netsuite(target_company)
  then raise exception using errcode='42501', message='Sin acceso a sincronizar NetSuite.'; end if;
  select * into run from public.eva_transaction_archive_runs r where r.company_id=target_company and r.run_id=target_run and r.user_id=auth.uid()
    and r.expires_at>now() for update;
  if not found then raise exception 'La sincronización caducó o pertenece a otra sesión.'; end if;
  if run.full_history and private.company_access(target_company) not in ('owner','admin')
  then raise exception using errcode='42501', message='Sin acceso a la carga histórica.'; end if;
  return run;
end
$$;

create or replace function public.eva_older_credits_to_verify(target_company uuid, before_day date)
returns table(number text) language plpgsql stable security definer set search_path='' as $$
begin
  if not private.can_sync_eva_netsuite(target_company)
  then raise exception 'Sin acceso a actualizar créditos.'; end if;
  return query
  select distinct upper(a.document->>'number')
  from public.eva_transaction_archive a
  where a.company_id=target_company and a.kind='credit'
    and private.eva_archive_document_access(target_company,a.document,'credit')
    and a.transaction_date<before_day and (a.document->>'balance')::bigint>0
    and upper(a.document->>'number') ~ '^CM[0-9]{1,18}$'
    and btrim(regexp_replace(lower(coalesce(a.document->>'status','')), '^.*:', '')) in ('','open','abierto','abierta')
  order by 1;
end
$$;
create function private.import_eva_customers_core(target_company uuid, file_name text,
  customer_rows jsonb, preview boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  created_count integer;
  updated_count integer;
  unchanged_count integer;
begin
  if customer_rows is null or jsonb_typeof(customer_rows) <> 'array' then
    raise exception 'La carga debe contener una lista de clientes.';
  end if;
  if jsonb_array_length(customer_rows) not between 1 and 10000
     or octet_length(customer_rows::text) > 40000000
     or preview is null or file_name is null or char_length(file_name) not between 1 and 255 then
    raise exception 'El archivo está vacío o excede el límite de importación.';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(customer_rows) as r(internal_id text, fields jsonb)
    where r.internal_id is null or r.internal_id !~ '^[1-9][0-9]{0,17}$'
      or r.fields is null or jsonb_typeof(r.fields) <> 'object'
  ) then
    raise exception 'La carga contiene un Internal ID o campos inválidos.';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(customer_rows) as r(internal_id text)
    group by r.internal_id having count(*) > 1
  ) then
    raise exception 'El archivo contiene Internal ID duplicados.';
  end if;

  select count(*) filter (where c.internal_id is null),
         count(*) filter (where c.internal_id is not null and c.fields || r.fields <> c.fields),
         count(*) filter (where c.internal_id is not null and c.fields || r.fields = c.fields)
    into created_count, updated_count, unchanged_count
    from jsonb_to_recordset(customer_rows) as r(internal_id text, fields jsonb)
    left join public.customers c on c.company_id = target_company and c.internal_id = r.internal_id;

  if not preview then
    insert into public.customers (company_id, internal_id, fields)
      select target_company, r.internal_id, r.fields
      from jsonb_to_recordset(customer_rows) as r(internal_id text, fields jsonb)
    on conflict (company_id, internal_id) do update set
      fields = customers.fields || excluded.fields, updated_at = now()
    where customers.fields <> customers.fields || excluded.fields;

    insert into public.customer_imports
      (company_id, uploaded_by, file_name, created_count, updated_count, unchanged_count)
      values (target_company, auth.uid(), file_name, created_count, updated_count, unchanged_count);
  end if;

  return jsonb_build_object('created', created_count, 'updated', updated_count, 'unchanged', unchanged_count);
end
$$;


revoke all on function private.import_eva_customers_core(uuid,text,jsonb,boolean) from public,anon,authenticated;

create or replace function public.import_customers(target_company uuid,file_name text,customer_rows jsonb,preview boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  perform private.lock_company_management(target_company);
  return private.import_eva_customers_core(target_company,file_name,customer_rows,preview);
end
$$;

create function public.sync_eva_customer_catalog(target_company uuid,customer_rows jsonb,preview boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not private.can_sync_eva_netsuite(target_company)
  then raise exception using errcode='42501', message='Sin acceso a actualizar el catálogo de NetSuite.'; end if;
  perform 1 from public.companies where id=target_company for update;
  if not private.can_sync_eva_netsuite(target_company)
  then raise exception using errcode='42501', message='Sin acceso a actualizar el catálogo de NetSuite.'; end if;
  if customer_rows='[]'::jsonb then
    return jsonb_build_object('created',0,'updated',0,'unchanged',0);
  end if;
  return private.import_eva_customers_core(target_company,'NetSuite-reporte-2865.xlsx',customer_rows,preview);
end
$$;
revoke all on function public.sync_eva_customer_catalog(uuid,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.sync_eva_customer_catalog(uuid,jsonb,boolean) to authenticated;

commit;
