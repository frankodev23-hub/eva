begin;

create table public.eva_netsuite_manual_permissions (
  company_id uuid not null references public.companies(id) on delete cascade,
  role_key text not null check (role_key in ('billing','credits_returns','collections') or role_key ~ '^[a-f0-9-]{36}$'),
  report text not null check (report in ('invoice','credit','other','customers','products','purchases')),
  primary key (company_id, role_key, report)
);
alter table public.eva_netsuite_manual_permissions enable row level security;
revoke all on public.eva_netsuite_manual_permissions from public, anon, authenticated;

create function public.eva_netsuite_manual_reports(target_company uuid)
returns text[] language sql stable security definer set search_path='' as $$
  select case
    when c.netsuite_account is distinct from '5616726' then array[]::text[]
    when private.company_access(target_company) in ('owner','admin')
      then array['invoice','credit','other','customers','products','purchases']
    else coalesce((
      select array_agg(distinct p.report order by p.report)
      from public.company_members m
      join public.eva_netsuite_manual_permissions p on p.company_id=m.company_id
      left join public.departments d on d.company_id=m.company_id and d.id=m.department_id
      where m.company_id=target_company and m.user_id=auth.uid() and m.active
        and (p.role_key=any(m.operational_roles) or exists (
          select 1 from public.company_roles r where r.company_id=m.company_id
            and (r.id=m.role_id or r.id=any(m.additional_role_ids))
            and (p.role_key=r.id::text or case p.role_key
              when 'billing' then private.followup_name_key(r.name) in ('facturacion','billing','facturacia n')
              when 'credits_returns' then private.followup_name_key(r.name) in ('creditos y retornos','credits and returns')
              when 'collections' then private.followup_name_key(r.name) in ('cuentas por cobrar','collections')
              else false end)
        ) or (p.role_key='billing' and private.followup_name_key(d.name) in ('facturacion','billing','facturacia n')))
    ),array[]::text[])
  end
  from public.companies c where c.id=target_company
$$;

create function public.eva_netsuite_manual_settings(target_company uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not private.can_sync_eva_netsuite(target_company) then
    raise exception using errcode='42501', message='Solo un administrador puede ver esta configuración.';
  end if;
  return coalesce((select jsonb_object_agg(role_key,reports) from (
    select role_key,array_agg(report order by report) as reports
    from public.eva_netsuite_manual_permissions where company_id=target_company group by role_key
  ) settings),'{}'::jsonb);
end
$$;

create function public.set_eva_netsuite_manual_reports(target_company uuid, target_role text, reports text[])
returns void language plpgsql security definer set search_path='' as $$
begin
  if not private.can_sync_eva_netsuite(target_company) then
    raise exception using errcode='42501', message='Solo un administrador puede cambiar esta configuración.';
  end if;
  if target_role is null or (target_role not in ('billing','credits_returns','collections') and not exists (
    select 1 from public.company_roles r where r.company_id=target_company
      and r.id::text=target_role and r.access_level='employee'
  )) then raise exception 'El rol no pertenece a esta empresa.'; end if;
  if reports is null or array_position(reports, null) is not null or
      not reports <@ array['invoice','credit','other','customers','products','purchases'] then
    raise exception 'La lista de reportes no es válida.';
  end if;
  perform 1 from public.companies where id=target_company for update;
  delete from public.eva_netsuite_manual_permissions where company_id=target_company and role_key=target_role;
  insert into public.eva_netsuite_manual_permissions(company_id, role_key, report)
    select distinct target_company,target_role,report from unnest(reports) as report;
end
$$;

revoke all on function public.eva_netsuite_manual_reports(uuid), public.eva_netsuite_manual_settings(uuid),
  public.set_eva_netsuite_manual_reports(uuid,text,text[]) from public, anon, authenticated;
grant execute on function public.eva_netsuite_manual_reports(uuid), public.eva_netsuite_manual_settings(uuid),
  public.set_eva_netsuite_manual_reports(uuid,text,text[]) to authenticated;

create function private.can_run_eva_netsuite_report(target_company uuid, report text)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(private.can_sync_eva_netsuite(target_company) or (
    report=any(public.eva_netsuite_manual_reports(target_company)) and exists (
      select 1 from private.eva_netsuite_sync_schedule s where s.company_id=target_company
        and s.worker_id=auth.uid() and s.leased_until>now()
    )
  ),false)
$$;
revoke all on function private.can_run_eva_netsuite_report(uuid,text) from public, anon, authenticated;

create or replace function public.claim_eva_netsuite_sync(target_company uuid, on_entry boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  claimed uuid;
  attempt_time timestamptz := now();
begin
  if not private.can_sync_eva_netsuite(target_company)
    and not (on_entry is true and coalesce(cardinality(public.eva_netsuite_manual_reports(target_company)),0)>0) then
    raise exception using errcode='42501', message='Sin acceso a sincronizar NetSuite.';
  end if;
  insert into private.eva_netsuite_sync_schedule as schedule
    (company_id, worker_id, lease_id, started_at, leased_until)
  values (target_company, auth.uid(), gen_random_uuid(), attempt_time, attempt_time + interval '15 minutes')
  on conflict (company_id) do update
    set worker_id=excluded.worker_id, lease_id=excluded.lease_id,
        started_at=excluded.started_at, leased_until=excluded.leased_until
    where schedule.leased_until<=attempt_time
      and (on_entry is true or greatest(schedule.started_at, coalesce(schedule.completed_at,schedule.started_at),schedule.leased_until) <= attempt_time - interval '5 minutes')
  returning lease_id into claimed;
  return claimed;
end
$$;

create or replace function public.last_eva_netsuite_sync(target_company uuid)
returns timestamptz language sql stable security definer set search_path='' as $$
  select s.completed_at from private.eva_netsuite_sync_schedule s
  where s.company_id=target_company and coalesce(cardinality(public.eva_netsuite_manual_reports(target_company)),0)>0
$$;

create or replace function public.start_eva_transaction_range(target_company uuid, document_kind text, first_day date, last_day date)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  new_id uuid := gen_random_uuid();
  today date := (now() at time zone 'America/New_York')::date;
begin
  if first_day is null or last_day is null or first_day > last_day or last_day > today then
    raise exception 'Indica un período de actualización válido hasta hoy.';
  end if;
  if document_kind is null or document_kind not in ('invoice','credit','other')
     or not private.can_run_eva_netsuite_report(target_company,document_kind) then
    raise exception using errcode='42501', message='Sin acceso a la actualización de NetSuite.';
  end if;
  delete from public.eva_transaction_archive_runs r where r.company_id=target_company and r.expires_at<=now();
  insert into public.eva_transaction_archive_runs
    (company_id, run_id, user_id, full_history, starts_on, ends_on, expires_at, target_kind)
    values (target_company,new_id,auth.uid(),false,first_day,last_day,now()+interval '10 minutes',document_kind)
    on conflict(company_id) do nothing;
  if not found then raise exception 'Ya hay una sincronización activa para esta empresa.'; end if;
  return jsonb_build_object('id',new_id,'from',first_day,'to',last_day);
end
$$;

create or replace function private.eva_archive_run(target_company uuid, target_run uuid)
returns public.eva_transaction_archive_runs language plpgsql security definer set search_path='' as $$
declare run public.eva_transaction_archive_runs;
begin
  select * into run from public.eva_transaction_archive_runs r where r.company_id=target_company and r.run_id=target_run and r.user_id=auth.uid()
    and r.expires_at>now() for update;
  if not found then raise exception 'La sincronización caducó o pertenece a otra sesión.'; end if;
  if not private.can_run_eva_netsuite_report(target_company,run.target_kind) then
    raise exception using errcode='42501', message='Sin acceso a sincronizar NetSuite.';
  end if;
  if run.full_history and private.company_access(target_company) not in ('owner','admin')
  then raise exception using errcode='42501', message='Sin acceso a la carga histórica.'; end if;
  return run;
end
$$;

create or replace function public.stage_eva_transaction_archive(target_company uuid,target_run uuid, document_kind text, first_day date,last_day date, records jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare run public.eva_transaction_archive_runs; batch daterange;
begin
  run := private.eva_archive_run(target_company,target_run);
  if run.target_kind is not null and document_kind is distinct from run.target_kind then
    if records='[]'::jsonb then return; end if;
    raise exception 'El lote no corresponde al tipo de documento autorizado.';
  end if;
  if first_day is null or last_day is null or first_day<run.starts_on or last_day>run.ends_on or first_day>last_day
    or document_kind not in ('invoice','credit','other') or jsonb_typeof(records) is distinct from 'array'
    or octet_length(records::text)>8388608 then raise exception 'Lote fuera del período o inválido.'; end if;
  if exists(select 1 from jsonb_array_elements(records) r where
    coalesce(r->>'id','') !~ '^([1-9][0-9]{0,17})?$'
    or coalesce(r->>'type','')='' or coalesce(r->>'kind','')<>document_kind
    or coalesce(r->>'customerId','') !~ '^([1-9][0-9]{0,17})?$'
    or coalesce(r->>'number','')=''
    or (run.target_reference is not null and
      (upper(r->>'number')<>run.target_reference or document_kind<>run.target_kind))
    or (run.full_history and nullif(r->>'created','')::date is null)
    or (r->>'date')::date is null
    or ((r->>'date')::date not between first_day and last_day
      and run.target_reference is null and (run.full_history or r->>'dateSource' is distinct from 'created'))
    or (r->>'amount' is not null
      and coalesce(r->>'amount','') !~ '^-?[0-9]{1,15}$')
    or (document_kind<>'other' and r->>'balance' is not null
      and coalesce(r->>'balance','') !~ '^[0-9]{1,15}$')
    or (document_kind='other' and r->>'balance' is not null and (r->>'balance') !~ '^-?[0-9]{1,15}$')
  ) then raise exception 'El lote tiene documentos sin identidad, fecha o saldo verificable.'; end if;
  batch:=daterange(first_day,last_day,'[]');
  if exists(select 1 from public.eva_transaction_archive_batches b where b.run_id=target_run and b.kind=document_kind and b.span&&batch and b.span<>batch)
  then raise exception 'Hay lotes superpuestos.'; end if;
  insert into public.eva_transaction_archive_batches values(target_run,document_kind,batch,records)
  on conflict(run_id,kind,span) do update set documents=excluded.documents;
  update public.eva_transaction_archive_runs set expires_at=now()+interval '10 minutes' where run_id=target_run;
end
$$;

create or replace function public.finish_eva_transaction_archive(target_company uuid,target_run uuid)
returns bigint language plpgsql security definer set search_path='' as $$
declare run public.eva_transaction_archive_runs; expected datemultirange; changed bigint;
begin
  run:=private.eva_archive_run(target_company,target_run);
  expected:=datemultirange(daterange(run.starts_on,run.ends_on,'[]'));
  if exists (
    select 1 from unnest(array['invoice','credit','other']) as expected_kind(kind)
    where (run.target_kind is null or run.target_kind=expected_kind.kind)
      and (select range_agg(b.span) from public.eva_transaction_archive_batches b
           where b.run_id=target_run and b.kind=expected_kind.kind) is distinct from expected
  ) then raise exception 'Faltan períodos del reporte. Se conservó el archivo anterior.'; end if;
  with incoming as (
    select b.kind,r as document,nullif(r->>'id','') as net_id,
      'csv:' || md5(lower(case when b.kind='other' then r->>'type' else b.kind end)
        || ':' || lower(r->>'number')) as csv_id
    from public.eva_transaction_archive_batches b cross join lateral jsonb_array_elements(b.documents) r
    where b.run_id=target_run and (run.target_kind is null or b.kind=run.target_kind)
  ), resolved as (
    select i.*,coalesce(i.net_id,
      (select a.record_id from public.eva_transaction_archive a
       where a.company_id=target_company and a.kind=i.kind and a.record_id !~ '^csv:'
         and lower(a.document->>'number')=lower(i.document->>'number')
         and (i.kind<>'other' or lower(a.document->>'type')=lower(i.document->>'type'))),i.csv_id) as resolved_id
    from incoming i
  )
  insert into public.eva_transaction_archive(company_id,kind,record_id,transaction_date,document)
  select target_company,r.kind,r.resolved_id,(r.document->>'date')::date,
    coalesce(previous.document,'{}'::jsonb) ||
    coalesce((select jsonb_object_agg(key,value) from jsonb_each(r.document)
      where value not in ('null'::jsonb,'""'::jsonb)),'{}'::jsonb)
  from resolved r
  left join public.eva_transaction_archive previous on previous.company_id=target_company
    and previous.kind=r.kind and previous.record_id=r.csv_id
  on conflict(company_id,kind,record_id) do update
    set transaction_date=excluded.transaction_date,
        document=eva_transaction_archive.document || excluded.document
    where eva_transaction_archive.transaction_date is distinct from excluded.transaction_date
       or eva_transaction_archive.document is distinct from eva_transaction_archive.document || excluded.document;
  get diagnostics changed=row_count;
  delete from public.eva_transaction_archive placeholder
  using public.eva_transaction_archive_batches b cross join lateral jsonb_array_elements(b.documents) r
  where b.run_id=target_run and placeholder.company_id=target_company and placeholder.kind=b.kind
    and nullif(r->>'id','') is not null
    and placeholder.record_id='csv:' || md5(lower(case when b.kind='other' then r->>'type' else b.kind end)
      || ':' || lower(r->>'number'));
  insert into public.eva_transaction_archive_state values(target_company,now(),run.starts_on,run.ends_on)
  on conflict(company_id) do update set completed_at=excluded.completed_at,starts_on=least(eva_transaction_archive_state.starts_on,excluded.starts_on),ends_on=greatest(eva_transaction_archive_state.ends_on,excluded.ends_on);
  delete from public.eva_transaction_archive_batches where run_id=target_run;
  delete from public.eva_transaction_archive_runs where run_id=target_run;
  return changed;
end
$$;

create or replace function public.sync_eva_customer_catalog(target_company uuid,customer_rows jsonb,preview boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not private.can_run_eva_netsuite_report(target_company,'customers')
  then raise exception using errcode='42501', message='Sin acceso a actualizar el catálogo de NetSuite.'; end if;
  perform 1 from public.companies where id=target_company for update;
  if not private.can_run_eva_netsuite_report(target_company,'customers')
  then raise exception using errcode='42501', message='Sin acceso a actualizar el catálogo de NetSuite.'; end if;
  if customer_rows='[]'::jsonb then
    return jsonb_build_object('created',0,'updated',0,'unchanged',0);
  end if;
  return private.import_eva_customers_core(target_company,'NetSuite-reporte-2865.xlsx',customer_rows,preview);
end
$$;

create or replace function public.merge_eva_credit_products(target_company uuid, products jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare imported integer;
begin
  if not private.can_run_eva_netsuite_report(target_company,'products') then
    raise exception using errcode='42501', message='Sin acceso al catálogo de créditos.';
  end if;
  if jsonb_typeof(products) is distinct from 'array' or jsonb_array_length(products)>20000 then
    raise exception 'Se requiere una lista de hasta 20,000 productos.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('credit_products:' || target_company::text, 0));
  insert into public.credit_products(company_id,code,display_name,sale_unit,base_price,product_type,last_modified,upc_code)
    select target_company,upper(btrim(p.code)),btrim(p.display_name),nullif(upper(btrim(p.sale_unit)),''),
      p.base_price,nullif(btrim(p.product_type),''),nullif(btrim(p.last_modified),''),nullif(btrim(p.upc_code),'')
    from jsonb_to_recordset(products) as p(code text,display_name text,sale_unit text,base_price numeric,
      product_type text,last_modified text,upc_code text)
    where nullif(btrim(p.code),'') is not null
  on conflict(company_id,code) do update set
    display_name=excluded.display_name,sale_unit=excluded.sale_unit,base_price=excluded.base_price,
    product_type=excluded.product_type,last_modified=excluded.last_modified,upc_code=excluded.upc_code;
  get diagnostics imported=row_count;
  return imported;
end
$$;

create or replace function public.save_eva_product_sales(target_company uuid, records jsonb, start_day date, end_day date)
returns integer language plpgsql security definer set search_path='' as $$
declare
  affected integer;
  today date := (now() at time zone 'America/New_York')::date;
begin
  if start_day is null and end_day is null then
    if not coalesce(private.company_access(target_company) in ('owner','admin'),false)
      and not private.can_manage_credit_products(target_company) then
      raise exception 'Sin acceso para importar el historial de compras.';
    end if;
  elsif start_day is null or end_day is null or start_day > end_day or end_day-start_day > 10
    or not private.can_run_eva_netsuite_report(target_company,'purchases')
    or end_day > today + 7
    or not exists (select 1 from private.eva_netsuite_sync_schedule s
      where s.company_id=target_company and s.worker_id=auth.uid() and s.leased_until>now()) then
    raise exception 'Sin acceso para sincronizar este intervalo.';
  end if;
  if jsonb_typeof(records) is distinct from 'array' or jsonb_array_length(records)>(case when start_day is not null and start_day=end_day then 20000 else 5000 end) then
    raise exception 'Lote de historial inválido.';
  end if;
  if start_day is not null and exists (
    select 1 from jsonb_array_elements(records) as row_data
    where (row_data->>'date')::date not between start_day and end_day
  ) then raise exception 'El reporte devolvió compras fuera del intervalo solicitado.'; end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('eva_product_sales:' || target_company::text,0));
  with incoming as materialized (
    select md5(jsonb_build_array(p."date",p.invoice,p.customer_id,p.code,p.quantity,p.unit_price,p.total,p.description)::text ||
      case when coalesce(p.raw_values,'{}'::jsonb)='{}'::jsonb then '' else p.raw_values::text end) as row_key,
      p."date" as sale_date,p.invoice,p.customer,p.customer_id,p.code,p.description,p.quantity,p.unit_price,p.total,p.seller,
      coalesce(p.raw_values,'{}'::jsonb) as raw_values
    from jsonb_to_recordset(records) p("date" date,invoice text,customer text,customer_id text,code text,
      description text,quantity numeric(18,6),unit_price numeric(12,2),total numeric(14,2),seller text,raw_values jsonb)
  ), removed as (
    delete from public.eva_product_sales p
    where start_day is not null and p.company_id=target_company and p.sale_date between start_day and end_day
      and p.row_key not in (select i.row_key from incoming i where i.row_key is not null)
  )
  insert into public.eva_product_sales(company_id,row_key,sale_date,invoice,customer,customer_id,code,description,quantity,unit_price,total,seller,raw_values)
    select distinct on (i.row_key) target_company,i.row_key,i.sale_date,i.invoice,i.customer,i.customer_id,i.code,i.description,i.quantity,i.unit_price,i.total,i.seller,i.raw_values
    from incoming i
    order by i.row_key, i.customer, i.seller
    on conflict (company_id,row_key) do update set customer=excluded.customer,seller=excluded.seller
      where start_day is not null and (eva_product_sales.customer,eva_product_sales.seller)
        is distinct from (excluded.customer,excluded.seller);
  get diagnostics affected = row_count;
  return affected;
end
$$;

create or replace function public.sync_eva_general_credit_934(target_company uuid, records jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare inserted integer;
begin
  if not private.can_run_eva_netsuite_report(target_company,'credit') then
    raise exception using errcode='42501', message='Sin acceso para sincronizar el detalle de créditos.';
  end if;
  if jsonb_typeof(records) is distinct from 'array' or jsonb_array_length(records)>250 then
    raise exception 'Lote del detalle de créditos inválido.';
  end if;
  if exists (select from jsonb_array_elements(records) r
     where coalesce(r->>'row_key','') !~ '^[0-9a-f]{64}:[1-9][0-9]{0,6}$'
       or nullif(r->>'credit_date','') is null or nullif(r->>'document_number','') is null) then
    raise exception 'Hay líneas del detalle de créditos sin fecha o documento.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('eva-credit-934:' || target_company::text,0));
  with incoming as materialized (
    select r->>'row_key' as row_key, (r->>'credit_date')::date as credit_date,
      r->>'document_number' as document_number, coalesce(r->>'location','') as location,
      r-'row_key' as fields, split_part(r->>'row_key',':',2)::integer as occurrence,
      private.eva_credit_934_identity(r) as identity
    from jsonb_array_elements(records) r
  ), documents as (
    select distinct credit_date,document_number from incoming
  ), stored_counts as (
    select e.credit_date,e.document_number,private.eva_credit_934_identity(e.fields) as identity,
      count(*) as occurrences
    from documents d
    join public.eva_general_credit_lines e
      on e.company_id=target_company and e.credit_date=d.credit_date and e.document_number=d.document_number
    group by 1,2,3
  )
  insert into public.eva_general_credit_lines(company_id,row_key,credit_date,document_number,location,fields)
  select target_company,i.row_key,i.credit_date,i.document_number,i.location,i.fields
  from incoming i
  left join stored_counts e using (credit_date,document_number,identity)
  where i.occurrence > coalesce(e.occurrences,0)
  on conflict(company_id,row_key) do nothing;
  get diagnostics inserted=row_count;
  return inserted;
end
$$;

create or replace function public.reconcile_eva_credit_draft_documents(target_company uuid)
returns integer language plpgsql security definer set search_path='' as $$
declare linked integer;
begin
  if not private.can_run_eva_netsuite_report(target_company,'credit') then
    raise exception using errcode='42501', message='Sin acceso a sincronizar créditos.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('eva-credit-cm:' || target_company::text,0));
  with candidates as (
    select d.id, upper(btrim(a.document->>'number')) as cm
    from public.credit_drafts d
    join public.eva_transaction_archive a on a.company_id=d.company_id and a.kind='credit'
      and a.transaction_date::text>=coalesce(nullif(d.details#>>'{submission,date}',''),d.credit_date::text)
      and upper(btrim(a.document->>'po'))=upper(btrim(coalesce(d.details#>>'{submission,po}',d.po)))
      and upper(btrim(a.document->>'number')) ~ '^CM[0-9]+$'
      and (case when nullif(a.document->>'customerId','') is not null
        then a.document->>'customerId'=coalesce(d.details#>>'{submission,customerId}',d.details#>>'{shops,0,internal_id}')
        else private.followup_name_key(a.document->>'customer')=private.followup_name_key(coalesce(d.details#>>'{submission,customerName}',d.customer_name)) end)
    where d.company_id=target_company and (d.workflow_status='sent' or d.details->'previouslySent'='true'::jsonb)
      and d.netsuite_document_number is null
  ), unique_document as (
    select id,min(cm) as cm from candidates group by id having count(distinct cm)=1
  ), unique_draft as (
    select id,cm,count(*) over(partition by cm) as drafts from unique_document
  )
  update public.credit_drafts d set netsuite_document_number=m.cm,updated_at=now()
  from unique_draft m where d.id=m.id and m.drafts=1 and d.netsuite_document_number is null
    and not exists (select from public.credit_drafts used
      where used.company_id=target_company and used.netsuite_document_number=m.cm);
  get diagnostics linked=row_count;
  return linked;
end
$$;

commit;
