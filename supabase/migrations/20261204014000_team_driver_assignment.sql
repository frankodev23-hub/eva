begin;

alter table public.company_invitations add column driver_label text;

create function private.driver_catalog_label(target_company uuid, requested text)
returns text language plpgsql stable security definer set search_path='' as $$
declare label text;
begin
  if nullif(btrim(requested),'') is null then return null; end if;
  select min(c.label) into label from public.route_catalog c
  where c.company_id=target_company and c.kind='driver' and c.label=btrim(requested);
  if label is null then raise exception 'Selecciona un conductor del catálogo de Facturación.'; end if;
  return label;
end
$$;

create function private.set_team_driver(target_company uuid,target_user uuid,requested text)
returns void language plpgsql security definer set search_path='' as $$
declare label text := private.driver_catalog_label(target_company,requested);
begin
  if label is null then
    delete from public.driver_route_assignments a where a.company_id=target_company and a.user_id=target_user;
    return;
  end if;
  if not exists(select 1 from public.company_members m join public.company_roles r
    on r.company_id=m.company_id and (r.id=m.role_id or r.id=any(m.additional_role_ids))
    where m.company_id=target_company and m.user_id=target_user and private.role_assignment(r.name)='driver') then
    raise exception 'El empleado necesita el rol Conductor.';
  end if;
  if exists(select 1 from public.company_invitations i where i.company_id=target_company
    and i.driver_label=label and i.expires_at>now() and i.email is distinct from
      (select lower(m.email) from public.company_members m where m.company_id=target_company and m.user_id=target_user)) then
    raise exception 'El conductor está reservado en otra invitación.';
  end if;
  insert into public.driver_route_assignments(company_id,user_id,route_label) values(target_company,target_user,label)
  on conflict(company_id,user_id) do update set route_label=excluded.route_label;
exception when unique_violation then raise exception 'Ese conductor ya está vinculado a otra cuenta.';
end
$$;

create function public.list_team_driver_catalog(target_company uuid)
returns table(label text,territory text)
language sql stable security definer set search_path='' as $$
  select c.label,string_agg(distinct nullif(btrim(c.territory),''), ' · ' order by nullif(btrim(c.territory),''))
  from public.route_catalog c
  where c.company_id=target_company and c.kind='driver' and private.is_location_admin(target_company)
  group by c.label order by c.label
$$;
revoke all on function public.list_team_driver_catalog(uuid) from public,anon,authenticated;
grant execute on function public.list_team_driver_catalog(uuid) to authenticated;

create function public.set_team_driver_assignment(target_company uuid,target_user uuid,target_driver_label text)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform private.lock_company_management(target_company);
  perform private.set_team_driver(target_company,target_user,target_driver_label);
end
$$;

create function public.update_employee_with_driver(target_company uuid,employee uuid,target_role uuid,target_location text,
  target_sales_rep text,employee_active boolean,extra_roles text[],additional_role_ids uuid[],additional_locations text[],target_driver_label text)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform public.update_employee_with_locations(target_company,employee,target_role,target_location,target_sales_rep,
    employee_active,extra_roles,additional_role_ids,additional_locations);
  if exists(select 1 from public.company_roles r where r.company_id=target_company
      and (r.id=target_role or r.id=any(additional_role_ids)) and private.role_assignment(r.name)='driver') then
    if nullif(btrim(target_driver_label),'') is null then raise exception 'Selecciona el conductor de Facturación.'; end if;
    perform private.set_team_driver(target_company,employee,target_driver_label);
  else
    perform private.set_team_driver(target_company,employee,null);
  end if;
end
$$;

create function public.invite_employee_with_driver(target_company uuid,employee_email text,target_role uuid,target_location text,
  target_sales_rep text,extra_roles text[],additional_role_ids uuid[],additional_locations text[],target_driver_label text)
returns void language plpgsql security definer set search_path='' as $$
declare label text;
begin
  perform public.invite_employee_with_locations(target_company,employee_email,target_role,target_location,target_sales_rep,
    extra_roles,additional_role_ids,additional_locations);
  if exists(select 1 from public.company_roles r where r.company_id=target_company
      and (r.id=target_role or r.id=any(additional_role_ids)) and private.role_assignment(r.name)='driver') then
    label:=private.driver_catalog_label(target_company,target_driver_label);
    if label is null then raise exception 'Selecciona el conductor de Facturación.'; end if;
    if exists(select 1 from public.driver_route_assignments a where a.company_id=target_company and a.route_label=label)
      or exists(select 1 from public.company_invitations i where i.company_id=target_company
        and i.driver_label=label and i.email<>lower(btrim(employee_email)) and i.expires_at>now()) then
      raise exception 'Ese conductor ya está vinculado a una cuenta o invitación.';
    end if;
  end if;
  update public.company_invitations i set driver_label=label where i.company_id=target_company and i.email=lower(btrim(employee_email));
end
$$;

create function private.link_invited_driver()
returns trigger language plpgsql security definer set search_path='' as $$
declare label text;
begin
  select i.driver_label into label from public.company_invitations i
  where i.company_id=new.company_id and i.email=lower(new.email) and i.role_id=new.role_id and i.expires_at>now();
  if label is not null then perform private.set_team_driver(new.company_id,new.user_id,label); end if;
  return new;
end
$$;
create trigger link_invited_driver after insert on public.company_members for each row execute function private.link_invited_driver();

create policy driver_assignment_own_read on public.driver_route_assignments for select to authenticated
  using (user_id=auth.uid() and private.company_access(company_id) is not null);

revoke all on function private.driver_catalog_label(uuid,text),private.set_team_driver(uuid,uuid,text),
  private.link_invited_driver(), public.set_team_driver_assignment(uuid,uuid,text),
  public.update_employee_with_driver(uuid,uuid,uuid,text,text,boolean,text[],uuid[],text[],text),
  public.invite_employee_with_driver(uuid,text,uuid,text,text,text[],uuid[],text[],text) from public,anon,authenticated;
grant execute on function public.set_team_driver_assignment(uuid,uuid,text),
  public.update_employee_with_driver(uuid,uuid,uuid,text,text,boolean,text[],uuid[],text[],text),
  public.invite_employee_with_driver(uuid,text,uuid,text,text,text[],uuid[],text[],text) to authenticated;

create index if not exists eva_open_finance_by_customer on public.eva_transaction_archive(company_id,kind,(document->>'customerId'))
  where kind in ('invoice','credit') and (document->>'balance')::bigint>0;
create index if not exists eva_open_finance_by_name on public.eva_transaction_archive(company_id,kind,(private.followup_name_key(document->>'customer')))
  where kind in ('invoice','credit') and (document->>'balance')::bigint>0 and nullif(document->>'customerId','') is null;

create function private.assigned_driver_stop_customer(target_company uuid,target_day date,target_sheet text,target_row text)
returns table(sheet_id text,row_key text,customer_id text,fields jsonb)
language sql stable security definer set search_path='' as $$
  select sheet->>'id', stop->>'key', c.internal_id, c.fields
  from public.driver_route_assignments a
  join public.company_members m on m.company_id=a.company_id and m.user_id=a.user_id and m.active
  join public.billing_route_folders f on f.company_id=a.company_id
    and f.route_date<=(now() at time zone 'America/New_York')::date
    and f.route_date=target_day
  join lateral (select sheet from jsonb_array_elements(f.sheets) sheet where sheet->>'id'=target_sheet) selected_sheet on true
  join lateral (select stop from jsonb_array_elements(sheet->'rows') stop where stop->>'key'=target_row and stop->>'kind'='INVOICE') selected_stop on true
  join lateral (
    select min(candidate.internal_id) as internal_id from public.customers candidate
    left join public.eva_transaction_archive invoice on invoice.company_id=f.company_id and invoice.kind='invoice'
      and invoice.record_id=nullif(stop->>'invoiceId','')
    where candidate.company_id=f.company_id and (
      candidate.internal_id=nullif(invoice.document->>'customerId','') or
      (nullif(invoice.document->>'customerId','') is null and nullif(private.followup_name_key(stop->>'customer'),'') is not null
        and private.followup_name_key(stop->>'customer') in
          (private.followup_name_key(candidate.fields->>'Name'),private.followup_name_key(candidate.fields->>'Company Name'))))
    having count(*)=1
  ) matched on true
  join public.customers c on c.company_id=f.company_id and c.internal_id=matched.internal_id
  where a.company_id=target_company and a.user_id=auth.uid()
    and exists(select 1 from public.company_roles r where r.company_id=m.company_id
      and (r.id=m.role_id or r.id=any(m.additional_role_ids)) and private.role_assignment(r.name)='driver')
    and sheet#>>'{header,driver}'=a.route_label and stop->>'kind'='INVOICE'
    and nullif(stop->>'key','') is not null and nullif(sheet->>'id','') is not null
$$;
create function public.load_driver_stop_finances(target_company uuid,target_customer text,target_day date,target_sheet text,target_row text)
returns table(kind text,documents jsonb,queried_at timestamptz)
language sql stable security definer set search_path='' as $$
  with permitted as materialized (
    select c.fields from public.customers c where c.company_id=target_company and c.internal_id=target_customer
      and exists(select 1 from public.companies company where company.id=target_company and company.netsuite_account='5616726')
      and exists(select 1 from private.assigned_driver_stop_customer(target_company,target_day,target_sheet,target_row) a
        where a.customer_id=target_customer)
  ), names as (
    select distinct private.followup_name_key(raw.name) as key from permitted p
    cross join lateral unnest(array[p.fields->>'Name',p.fields->>'Company Name']) raw(name)
    where nullif(private.followup_name_key(raw.name),'') is not null
      and not exists(select 1 from public.customers other where other.company_id=target_company and other.internal_id<>target_customer
        and (private.followup_name_key(raw.name)=private.followup_name_key(other.fields->>'Name')
          or private.followup_name_key(raw.name)=private.followup_name_key(other.fields->>'Company Name')))
  ), portfolio as (
    select s.payload,s.updated_at from public.receivables_snapshots s
    where s.company_id=target_company and s.scope='business' and exists(select 1 from names)
    order by s.updated_at desc,s.user_id limit 1
  ), archive_state as (
    select completed_at from public.eva_transaction_archive_state where company_id=target_company
  ), sources as (
    select s.kind,s.documents,s.queried_at,0 as priority from public.customer_financial_snapshots s
    where s.company_id=target_company and s.customer_id=target_customer and s.user_id=auth.uid() and exists(select 1 from permitted) and not exists(select 1 from archive_state)
    union all
    select s.kind,s.documents,s.queried_at,2 as priority from public.customer_financial_snapshots s
    join public.company_members admin on admin.company_id=s.company_id and admin.user_id=s.user_id and admin.active
    join public.company_roles role on role.company_id=admin.company_id and role.id=admin.role_id
    where s.company_id=target_company and s.customer_id=target_customer and s.kind='credits'
      and s.user_id<>auth.uid() and role.access_level in ('owner','admin') and exists(select 1 from permitted) and not exists(select 1 from archive_state)
    union all
    select k.summary_kind, coalesce((select jsonb_agg(jsonb_build_object('number',a.document->>'number',
      'id',a.record_id,'cents',(a.document->>'balance')::bigint * k.sign) order by a.transaction_date desc,a.record_id)
      from (
        select doc.record_id,doc.document,doc.transaction_date,doc.kind from public.eva_transaction_archive doc
        where doc.company_id=target_company and doc.kind=k.archive_kind and doc.kind in ('invoice','credit') and (doc.document->>'balance')::bigint>0
          and doc.document->>'customerId'=target_customer
        union all
        select doc.record_id,doc.document,doc.transaction_date,doc.kind from names
        join public.eva_transaction_archive doc on doc.company_id=target_company and doc.kind=k.archive_kind and doc.kind in ('invoice','credit')
          and (doc.document->>'balance')::bigint>0 and nullif(doc.document->>'customerId','') is null
          and private.followup_name_key(doc.document->>'customer')=names.key
      ) a
      where true
        and (a.kind<>'credit' or btrim(regexp_replace(lower(coalesce(a.document->>'status','')), '^.*:', '')) in ('open','abierto','abierta'))
        and btrim(regexp_replace(lower(coalesce(a.document->>'status','')), '^.*:', '')) not in
          ('paid in full','fully applied','voided','pagada en su totalidad','pagado en su totalidad','aplicado en su totalidad')
      ), '[]'::jsonb),
      st.completed_at, -1
    from archive_state st cross join (values ('invoice','invoices',1),('credit','credits',-1)) k(archive_kind,summary_kind,sign)
    where exists(select 1 from permitted) and (exists(select 1 from names)
      or exists(select 1 from public.eva_transaction_archive a
        where a.company_id=target_company and a.kind=k.archive_kind and a.document->>'customerId'=target_customer))
    union all
    select 'invoices',coalesce((select jsonb_agg(distinct jsonb_build_object('number',i->>'number','id',i->>'id','cents',i->'balance'))
      from jsonb_array_elements(p.payload->'customers') c cross join lateral jsonb_array_elements(c->'invoices') i
      where private.followup_name_key(c->>'name') in(select key from names)),'[]'::jsonb),p.updated_at,1 from portfolio p
    where not exists(select 1 from archive_state) and ( coalesce((p.payload->>'missing')::integer,0)=0 or exists(
      select 1 from jsonb_array_elements(p.payload->'customers') row
      where private.followup_name_key(row->>'name') in(select key from names)))
    union all
    select 'credits',coalesce((select jsonb_agg(d-'customer') from jsonb_array_elements(cc.documents) d
      where private.followup_name_key(d->>'customer') in(select key from names)),'[]'::jsonb),cc.queried_at,1
    from public.company_credit_cache cc where cc.company_id=target_company and exists(select 1 from names) and not exists(select 1 from archive_state)
  )
  select distinct on (s.kind) s.kind,s.documents,s.queried_at from sources s order by s.kind,s.queried_at desc,s.priority
$$;
revoke all on function private.assigned_driver_stop_customer(uuid,date,text,text),
  public.load_driver_stop_finances(uuid,text,date,text,text) from public,anon,authenticated;
grant execute on function public.load_driver_stop_finances(uuid,text,date,text,text) to authenticated;

commit;
