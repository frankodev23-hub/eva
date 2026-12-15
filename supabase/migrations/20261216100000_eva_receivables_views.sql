begin;
set local lock_timeout = '2s';

create function public.eva_receivables_portfolio(c uuid)
returns jsonb language plpgsql stable security definer set search_path = '' set statement_timeout = '5s' as $$
declare viewer record; capture record; result jsonb;
begin
  select * into viewer from private.eva_employee_permissions(c,auth.uid());
  if private.receivables_snapshot_scope(c) is null then
    raise exception using errcode='42501', message='Sin acceso a Cobranzas.';
  end if;
  if viewer.access_level not in ('owner','admin') and coalesce(cardinality(viewer.locations),0)=0 then
    raise exception using errcode='42501', message='No tienes locaciones autorizadas.';
  end if;
  select * into capture from eva_sync.publication_pilot where company_id=c and source='openInvoices';
  if not found then return null; end if;
  with authorized_customers as materialized (
    select x.internal_id,x.fields,x.location_key from public.customers x
    where x.company_id=c and (viewer.access_level in ('owner','admin') or x.location_key=any(viewer.locations))
  ), open_documents as materialized (
    select i.internal_id, i.payload, x.internal_id customer_id, x.fields,
      eva_sync.ev_numeric(i.payload->>'amount_remaining') balance
    from eva_sync.open_balance_seen s
    join eva_sync.invoices i on (i.company_id,i.internal_id)=(s.company_id,s.internal_id)
    join authorized_customers x on x.internal_id=i.payload->>'customer_id'
    where s.company_id=c and s.source='openInvoices' and s.last_seen_run=capture.run_id
      and i.payload->>'currency'='USD'
      and lower(btrim(regexp_replace(coalesce(i.payload->>'status',''), '^.*:', ''))) in ('open','abierta','abierto','partially paid','parcialmente pagada')
      and not eva_sync.document_excluded(c,'invoice',i.internal_id)
  ), grouped as (
    select customer_id,fields,jsonb_agg(jsonb_build_object(
      'id',internal_id,'number',payload->>'document_number','balance',round(balance*100)::bigint,
      'created',coalesce(private.legacy_route_date(split_part(payload->>'created_at',' ',1))::text,''),
      'due',coalesce(private.legacy_route_date(payload->>'due_date')::text,''),'daysOpen',''
    ) order by internal_id) invoices from open_documents where balance>0 group by customer_id,fields
  )
  select jsonb_build_object('updated',capture.published_at,
    'provisional',not coalesce((capture.result->>'completeness_verified')::boolean,false),
    'missing',case when viewer.access_level in ('owner','admin') then coalesce((capture.result->>'missing_retained')::integer,0) else 0 end,
    'locations',coalesce((select jsonb_agg(location order by location) from (
      select distinct nullif(btrim(fields->>'Customer Location'),'') location from authorized_customers
    ) l where location is not null),'[]'::jsonb),
    'customers',coalesce(jsonb_agg(jsonb_build_object('id',customer_id,
      'name',coalesce(nullif(fields->>'Name',''),fields->>'Company Name',customer_id),
      'location',coalesce(btrim(fields->>'Customer Location'),''),'seller',coalesce(fields->>'Sales Rep',''),
      'route',coalesce(fields->>'CAD Territory',''),'invoices',invoices)),'[]'::jsonb))
  into result from grouped;
  return result;
end $$;

create function public.eva_receivables_delivery_plan(c uuid,d date)
returns table(sheet_id text,route text,driver text,vehicle text,customer_id text,customer text,outcome text,documents jsonb,reports jsonb)
language plpgsql stable security definer set search_path = '' set statement_timeout = '5s' as $$
declare viewer record;
begin
  select * into viewer from private.eva_employee_permissions(c,auth.uid());
  if private.receivables_snapshot_scope(c) is null or
    (viewer.access_level not in ('owner','admin') and coalesce(cardinality(viewer.locations),0)=0) then
      raise exception using errcode='42501', message='Sin acceso a entregas.';
  end if;
  return query
  with assignments as (
    select a.sheet_id,a.resource_id,a.driver_label,false cancelled
    from private.eva_route_dispatch a where (a.company_id,a.day)=(c,d)
    union all
    select cancelled.sheet_id,cancelled.resource_id,null::text,true
    from (
      select distinct on (z.sheet_id) z.sheet_id,z.resource_id
      from private.eva_route_cancellations z where (z.company_id,z.day)=(c,d)
        and not exists(select from private.eva_route_dispatch a where (a.company_id,a.day,a.sheet_id)=(c,d,z.sheet_id))
      order by z.sheet_id,z.cancelled_at desc
    ) cancelled
  )
  select a.sheet_id,f.sheet#>>'{header,route}',
    coalesce(driver_catalog.display_name,a.driver_label,f.sheet#>>'{header,driver}'),
    f.sheet#>>'{header,vehicle}',x.internal_id,coalesce(x.fields->>'Name',x.fields->>'Company Name',x.internal_id),
    case when a.cancelled then 'cancelled'
      when bool_and(report.outcome is not distinct from 'delivered') filter(where stop.doc->>'kind'='INVOICE') then 'delivered'
      when bool_or(report.outcome in ('partial','delivered')) then 'partial'
      when bool_or(report.outcome='failed') then 'failed'
      when bool_or(activity.kind='issue') then 'issue'
      when bool_or(activity.kind='rescheduled') then 'rescheduled'
      when bool_or(activity.kind='arrived') then 'arrived'
      when bool_or(activity.kind='en_route') then 'en_route'
      else 'pending' end,
    jsonb_agg(jsonb_build_object('number',stop.doc->>'document','type',stop.doc->>'kind') order by stop.position),
    coalesce(jsonb_agg(jsonb_build_object('payment',report.payment,'amount',report.amount,'notes',report.notes,
      'returned',report.returned,'complaint',report.complaint)) filter(where report.outcome is not null),'[]'::jsonb)
  from assignments a
  join private.delivery_sheets f on f.company_id=c and f.route_day=d and f.sheet->>'id'=a.sheet_id
  left join public.route_catalog driver_catalog on (driver_catalog.company_id,driver_catalog.resource_id)=(c,a.resource_id)
  cross join lateral jsonb_array_elements(f.sheet->'rows') with ordinality stop(doc,position)
  join public.customers x on x.company_id=c and x.internal_id=private.eva_delivery_document_customer(c,stop.doc)
    and (viewer.access_level in ('owner','admin') or x.location_key=any(viewer.locations))
  left join lateral (
    select r.outcome,r.payment,r.amount,r.notes,r.returned,r.complaint from public.driver_delivery_results r
    where (r.company_id,r.delivery_day,r.sheet_id,r.row_key,r.invoice)=(c,d,a.sheet_id,stop.doc->>'key',stop.doc->>'document')
    order by r.updated_at desc limit 1
  ) report on true
  left join lateral (
    select r.kind from private.eva_route_activity r
    where (r.company_id,r.day,r.sheet_id,r.row_key)=(c,d,a.sheet_id,stop.doc->>'key')
      and r.kind in ('issue','rescheduled','arrived','en_route')
    order by r.id desc limit 1
  ) activity on true
  where stop.doc->>'kind' in ('INVOICE','CREDIT')
  group by a.sheet_id,f.sheet#>>'{header,route}',coalesce(driver_catalog.display_name,a.driver_label,f.sheet#>>'{header,driver}'),
    f.sheet#>>'{header,vehicle}',x.internal_id,coalesce(x.fields->>'Name',x.fields->>'Company Name',x.internal_id),a.cancelled
  order by min(f.sheet_order),min(stop.position);
end $$;

create function public.eva_receivables_notices(c uuid, completed boolean)
returns table(id uuid,customer_name text,body text,due_at timestamptz,completed_at timestamptz,
  created_at timestamptz,attachment_path text,attachment_name text)
language sql stable security definer set search_path = '' as $$
  with viewer as materialized (
    select p.* from private.eva_employee_permissions(c,auth.uid()) p
    where private.receivables_snapshot_scope(c) is not null
  )
  select f.id,coalesce(x.fields->>'Company Name',x.fields->>'Name',x.internal_id),
    f.body,n.due_at,n.completed_at,f.created_at,f.attachment_path,f.attachment_name
  from viewer v
  join public.customer_notifications n on n.company_id=c and n.recipient_id=auth.uid()
  join public.customer_followups f on (f.company_id,f.id)=(c,n.followup_id)
  join public.customers x on (x.company_id,x.internal_id)=(c,f.internal_id)
  where (n.completed_at is not null)=completed
    and (v.access_level in ('owner','admin') or x.location_key=any(v.locations))
    and private.eva_driver_notice_allowed(c,f.id,x.internal_id,private.can_read_customer(c,x.location_key,x.sales_rep_key))
  order by coalesce(n.due_at,f.created_at),f.id
  limit 100
$$;

revoke all on function public.eva_receivables_portfolio(uuid),public.eva_receivables_delivery_plan(uuid,date),public.eva_receivables_notices(uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.eva_receivables_portfolio(uuid),public.eva_receivables_delivery_plan(uuid,date),public.eva_receivables_notices(uuid,boolean) to authenticated;
-- Preserve the exact producer definition and alter only the malformed separators.
create table private.eva_receivables_notice_encoding_rollback (original text not null, installed text not null);
revoke all on private.eva_receivables_notice_encoding_rollback from public,anon,authenticated,service_role;
do $$
declare
  target regprocedure := 'public.record_driver_delivery(uuid,date,text,text,text,text,numeric,text,boolean,boolean,text,text,text)'::regprocedure;
  original text := pg_get_functiondef(target);
  corrected text := replace(original,chr(194)||chr(183),chr(183));
begin
  if original<>corrected then
    execute corrected;
    insert into private.eva_receivables_notice_encoding_rollback values(original,pg_get_functiondef(target));
  end if;
end $$;

notify pgrst,'reload schema';
commit;
