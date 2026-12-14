begin;
set local lock_timeout='2s';

create table private.eva_billing_synced_rollback (signature text primary key, definition text not null);
revoke all on private.eva_billing_synced_rollback from public,anon,authenticated,service_role;
insert into private.eva_billing_synced_rollback
select signature,pg_get_functiondef(signature::regprocedure)
from unnest(array['public.read_eva_billing_documents(uuid,date,date)',
  'public.eva_validate_route_export(uuid,jsonb)','private.assigned_driver_customers(uuid,date)',
  'private.assigned_driver_stop_customer(uuid,date,text,text)']) signature;

create function private.eva_billing_synced_invoice(c uuid, invoice_id text, payload jsonb, invoice_day date)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id',invoice_id,'kind','invoice','type','Invoice',
    'number',payload->>'document_number','date',invoice_day,'dateSource','transaction',
    'customerId',x.internal_id,'customer',coalesce(nullif(btrim(payload->>'customer_name'),''),
      nullif(btrim(x.fields->>'Company Name'),''),x.fields->>'Name'),
    'status','Open','amount',round(eva_sync.ev_numeric(payload->>'amount')*100),
    'balance',round(eva_sync.ev_numeric(payload->>'amount_remaining')*100),
    'seller',coalesce(nullif(btrim(payload->>'sales_rep'),''),x.fields->>'Sales Rep'),
    'territory',coalesce(nullif(btrim(payload->>'territory'),''),x.fields->>'CAD Territory'),
    'location',coalesce(nullif(btrim(x.fields->>'Customer Location'),''),nullif(btrim(payload->>'customer_location'),''),payload->>'location'))
  from public.customers x cross join private.eva_employee_permissions(c,auth.uid()) p
  where (x.company_id,x.internal_id)=(c,nullif(btrim(payload->>'customer_id'),''))
    and p.billing and (p.access_level in ('owner','admin') or x.location_key=any(p.locations))
    and lower(btrim(payload->>'status'))='open' and upper(btrim(payload->>'currency'))='USD'
    and nullif(btrim(payload->>'document_number'),'') is not null
    and eva_sync.ev_numeric(payload->>'amount_remaining')>0
    and not eva_sync.document_excluded(c,'invoice',invoice_id)
$$;
revoke all on function private.eva_billing_synced_invoice(uuid,text,jsonb,date) from public,anon,authenticated,service_role;

create or replace function public.read_eva_billing_documents(target_company uuid,first_day date,last_day date)
returns table(id text,document jsonb) language sql stable security definer set search_path='' as $$
  with access as materialized (
    select 1 where private.can_manage_route_catalog(target_company)
      and first_day<=last_day
  ), invoice_dates as materialized (
    select d::date invoice_day, spelling
    from access cross join generate_series(first_day::timestamp,last_day::timestamp,interval '1 day') d
    cross join lateral (
      select distinct spelling from unnest(array[to_char(d,'YYYY-MM-DD'),to_char(d,'MM/DD/YYYY'),
        to_char(d,'FMMM/FMDD/YYYY'),to_char(d,'FMMM/DD/YYYY'),to_char(d,'MM/FMDD/YYYY')]) spelling
    ) date_spellings
  ), current_invoices as (
    select i.internal_id id, a.invoice_day, 'invoice' kind, b.doc
    from invoice_dates a
    join eva_sync.invoices i on i.company_id=target_company and i.payload->>'transaction_date'=a.spelling
    cross join lateral (select private.eva_billing_synced_invoice(target_company,i.internal_id,i.payload,a.invoice_day) doc) b
    where b.doc is not null and private.eva_archive_document_access(target_company,b.doc,'invoice')
  ), legacy as (
    select a.record_id id,a.transaction_date invoice_day,a.kind,
      a.document || jsonb_strip_nulls(jsonb_build_object(
        'territory',coalesce(nullif(btrim(a.document->>'territory'),''),nullif(btrim(c.fields->>'CAD Territory'),'')),
        'seller',coalesce(nullif(btrim(a.document->>'seller'),''),nullif(btrim(c.fields->>'Sales Rep'),'')),
        'location',coalesce(nullif(btrim(a.document->>'location'),''),nullif(btrim(c.fields->>'Customer Location'),'')))) doc
    from access cross join public.eva_transaction_archive a
    left join public.customers c on c.company_id=a.company_id and c.internal_id=nullif(btrim(a.document->>'customerId'),'')
    where a.company_id=target_company and a.kind in ('invoice','credit')
      and a.transaction_date between first_day and last_day and lower(btrim(a.document->>'status'))='open'
      and not eva_sync.document_excluded(target_company,a.kind,a.record_id)
      and private.eva_archive_document_access(target_company,a.document,a.kind)
      and (a.kind<>'invoice' or not exists(select from eva_sync.invoices i
        where (i.company_id,i.internal_id)=(a.company_id,a.record_id)))
  )
  select r.id,r.doc from (select * from current_invoices union all select * from legacy) r
  order by r.invoice_day,r.kind,r.id
$$;

-- Reuse the same current invoice and the existing export validation for its amount and caller scope.
do $$
declare ddl text; anchor text :=
  'join public.eva_transaction_archive a on (a.company_id,a.kind,a.record_id) = (target_company,r.source_kind,r.invoice_id)';
begin
  select definition into strict ddl from private.eva_billing_synced_rollback
    where signature='public.eva_validate_route_export(uuid,jsonb)';
  if strpos(ddl,anchor)=0 then raise exception 'Definición inesperada del verificador de exportación'; end if;
  execute replace(ddl,anchor,$source$
    join lateral (
      select i.company_id,'invoice'::text kind,i.internal_id record_id,
        private.eva_billing_synced_invoice(target_company,i.internal_id,i.payload,null) document
      from eva_sync.invoices i where r.source_kind='invoice' and (i.company_id,i.internal_id)=(target_company,r.invoice_id)
      union all
      select a.company_id,a.kind,a.record_id,a.document
      from public.eva_transaction_archive a
      where (a.company_id,a.kind,a.record_id)=(target_company,r.source_kind,r.invoice_id)
        and (a.kind<>'invoice' or not exists(select from eva_sync.invoices i
          where (i.company_id,i.internal_id)=(a.company_id,a.record_id)))
    ) a on a.document is not null
  $source$);
end $$;

-- Resolve the same customer by document identity once the assigned route opens for its driver.
do $$
declare original record;
declare anchor text := 'nullif(invoice.document->>''customerId'','''')';
declare replacement text := $lookup$
  coalesce((select nullif(btrim(i.payload->>'customer_id'),'') from eva_sync.invoices i
    where i.company_id=f.company_id and i.internal_id=stop->>'invoiceId'
      and i.payload->>'document_number'=stop->>'document'),nullif(invoice.document->>'customerId',''))
$lookup$;
begin
  for original in select definition from private.eva_billing_synced_rollback where signature like 'private.assigned_driver_%' loop
    if strpos(original.definition,anchor)=0 then raise exception 'Resolución de cliente de ruta inesperada'; end if;
    execute replace(original.definition,anchor,replacement);
  end loop;
end $$;
commit;
