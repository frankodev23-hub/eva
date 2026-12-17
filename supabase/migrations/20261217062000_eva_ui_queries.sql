begin;
set local lock_timeout='2s';
set local search_path='';
create table if not exists private.eva_ui205_restore(signature text primary key, original text, installed text);
revoke all on private.eva_ui205_restore from public,anon,authenticated,service_role;
alter table private.eva_ui205_restore enable row level security;
do $backup$
declare f regprocedure;
begin
 foreach f in array array['public.eva_receivables_portfolio(uuid)'::regprocedure,'private.eva_client_document(uuid,jsonb)'::regprocedure,'eva_compact.eva_report_rows(uuid,date,date)'::regprocedure] loop
  if exists(select from private.eva_ui205_restore where signature=f::text and installed<>md5(pg_get_functiondef(f))) then raise exception 'Drift %',f;end if;
  insert into private.eva_ui205_restore values(f::text,pg_get_functiondef(f),null) on conflict do nothing;
 end loop;
end $backup$;
create or replace function private.eva_client_document(c uuid, doc jsonb) returns boolean language plpgsql stable security definer set search_path='' as $doc$
declare s record; k text:=nullif(btrim($2->>'customerId'),''); name_key text;
begin
 select * into s from private.eva_client_scope(c);
 if not found then return false; end if;
 if not s.portfolio then return true; end if;
 if k is null and $2->>'id' ~ '^[0-9]{1,18}$' then
   select h.customer_id::text into k from eva_compact.sales_details_header h
     where h.company_id=c and h.doc=($2->>'id')::bigint;
 end if;
 if k is null then
   name_key:=nullif(private.followup_name_key($2->>'customer'),'');
   select min(x.internal_id) into k from public.customers x
     where x.company_id=c and name_key in (private.followup_name_key(x.fields->>'Name'),
       private.followup_name_key(x.fields->>'Company Name')) having count(*)=1;
 end if;
 return exists(select from public.customers x where x.company_id=c and x.internal_id=k
   and x.location_key=any(s.locations) and x.sales_rep_key=s.rep);
end $doc$;
create or replace function eva_compact.eva_report_rows(target_company uuid,first_day date,last_day date)
returns table(day date,invoice jsonb) language plpgsql stable security definer set search_path='' as $report$
declare s record;
begin
 select * into s from private.eva_client_scope(target_company);
 if not found then return; end if;
 if s.portfolio then
  if nullif(private.followup_name_key(s.rep),'') is null then return; end if;
  return query
  with allowed as materialized (
   select x.internal_id from public.customers x where x.company_id=target_company and x.location_key=any(s.locations) and x.sales_rep_key=s.rep
  ), archive as materialized (
   select a.transaction_date d,a.document||jsonb_build_object('id',a.record_id) i
   from public.eva_transaction_archive a where a.company_id=target_company and a.kind='invoice'
    and a.transaction_date between first_day and last_day and a.document->>'amount' is not null
    and private.followup_name_key(a.document->>'seller')=private.followup_name_key(s.rep)
    and exists(select from public.eva_transaction_archive_state st where st.company_id=target_company)
  ), rows_in_scope as (
   select d,i from archive
   union all
   select r.sale_day,r.invoice from eva_compact.reporting_invoice_rows r
   where r.company_id=target_company and r.month_start between date_trunc('month',first_day::timestamp)::date and last_day
    and r.sale_day between first_day and last_day and private.followup_name_key(r.invoice->>'seller')=private.followup_name_key(s.rep)
    and not exists(select from archive a where a.d=r.sale_day and a.i->>'number'=r.invoice->>'number')
  ), identified as materialized (
   select r.d,r.i,coalesce(nullif(btrim(r.i->>'customerId'),''),h.customer_id::text) k
   from rows_in_scope r left join eva_compact.sales_details_header h on h.company_id=target_company
    and h.doc=case when r.i->>'id' ~ '^[0-9]{1,18}$' then (r.i->>'id')::bigint end
   where not exists(select from eva_sync.document_exclusions e where e.company_id=target_company and e.document_type='invoice' and e.internal_id=r.i->>'id')
  ), names as materialized (
   select n.key,min(x.internal_id) k from public.customers x
   cross join lateral (select private.followup_name_key(x.fields->>'Name') key union select private.followup_name_key(x.fields->>'Company Name')) n
   where x.company_id=target_company and n.key<>'' and exists(select from identified where k is null)
   group by n.key having count(*)=1
  )
  select r.d,r.i from identified r left join names n on r.k is null and n.key=private.followup_name_key(r.i->>'customer')
   join allowed a on a.internal_id=coalesce(r.k,n.k);
  return;
 end if;


declare management boolean; seller text;
  scoped_locations text[] := private.general_sales_locations(target_company);
begin
  if scoped_locations is not null then

    return query select r.day,private.general_sales_invoice(r.invoice)
    from eva_compact.eva_visible_invoice_rows(target_company,first_day,last_day,true,null) r
    where private.eva_client_document(target_company,r.invoice);
    return;
  end if;
  management := coalesce(private.company_access(target_company),'') in ('owner','admin');
  if not management and private.eva_sales_seller(target_company) then
    select private.followup_name_key(m.sales_rep) into seller from public.company_members m
    where m.company_id=target_company and m.user_id=auth.uid() and m.active;
    if coalesce(seller,'')='' then raise exception 'No tienes un vendedor asignado.' using errcode='42501'; end if;
  end if;
  return query select r.day,r.invoice from eva_compact.eva_visible_invoice_rows(target_company,first_day,last_day,management,seller) r
    where private.eva_client_document(target_company,r.invoice);
end

;end $report$;
create or replace function public.eva_receivables_slice(c uuid,after_key text,overview boolean) returns jsonb language plpgsql stable security definer set search_path='' set statement_timeout='5s' as $slice$
declare viewer record; capture record; result jsonb;
begin
  select * into viewer from private.eva_employee_permissions(c,auth.uid());
  if private.receivables_snapshot_scope(c) is null then
    raise exception using errcode='42501', message='Sin acceso a Cobranzas.';
  end if;

  select * into capture from eva_sync.publication_pilot where company_id=c and source='openInvoices';
  if not found or capture.published_at not between now()-interval '30 minutes' and now() then return null; end if;
  with viewer_scope as materialized (select * from private.eva_client_scope(c)), authorized_customers as materialized (
    select x.internal_id,x.fields,x.location_key from public.customers x cross join viewer_scope vs
    where x.company_id=c and (not vs.portfolio or (vs.rep=x.sales_rep_key and x.location_key=any(vs.locations)))
  ), open_documents as materialized (
    select i.internal_id, i.payload, x.internal_id customer_id, x.fields,
      eva_sync.ev_numeric(i.payload->>'amount_remaining') balance
    from eva_sync.open_balance_seen s
    join eva_sync.invoices i on (i.company_id,i.internal_id)=(s.company_id,s.internal_id)
    join authorized_customers x on x.internal_id=i.payload->>'customer_id'
    where s.company_id=c and s.source='openInvoices' and s.last_seen_run=capture.run_id
      and capture.published_at between now()-interval '30 minutes' and now()
      and private.eva_settlement_amount(s.amount_remaining)=private.eva_settlement_amount(i.payload->>'amount_remaining')
      and i.payload->>'currency'='USD'
      and lower(btrim(regexp_replace(coalesce(i.payload->>'status',''), '^.*:', ''))) in ('open','abierta','abierto','partially paid','parcialmente pagada')
      and not exists (select from eva_sync.document_exclusions e where e.company_id=c and e.document_type='invoice' and e.internal_id=i.internal_id)
    and (after_key is null or x.internal_id>after_key)
  ), keys as (select distinct customer_id from open_documents where balance>0 order by 1 limit case when overview then null else 401 end),
  grouped as (
    select customer_id,fields,jsonb_agg(jsonb_build_object(
      'id',internal_id,'number',payload->>'document_number','balance',round(balance*100)::bigint,
      'created',coalesce(private.legacy_route_date(split_part(payload->>'created_at',' ',1))::text,''),
      'due',coalesce(private.legacy_route_date(payload->>'due_date')::text,''),'daysOpen',''
    ) order by internal_id) invoices from open_documents where not overview and balance>0 and customer_id in (select customer_id from keys order by 1 limit 400) group by customer_id,fields
  )
  select jsonb_build_object('updated',capture.published_at,
    'provisional',not coalesce((capture.result->>'completeness_verified')::boolean,false),
    'missing',case when viewer.access_level in ('owner','admin') then coalesce((capture.result->>'missing_retained')::integer,0) else 0 end,
    'next',case when (select count(*) from keys)>400 and not overview then max(customer_id) end,
    'summary',case when overview then (select jsonb_build_object('count',count(*),'clients',count(distinct customer_id),'amount',sum(round(balance*100))) from open_documents where balance>0) end,
    'locations',case when after_key is null and not overview then coalesce((select jsonb_agg(location order by location) from (
      select distinct nullif(btrim(fields->>'Customer Location'),'') location from authorized_customers
    ) l where location is not null),'[]'::jsonb) end,
    'customers',coalesce(jsonb_agg(jsonb_build_object('id',customer_id,
      'name',coalesce(nullif(fields->>'Name',''),fields->>'Company Name',customer_id),
      'location',coalesce(btrim(fields->>'Customer Location'),''),'seller',coalesce(fields->>'Sales Rep',''),
      'route',coalesce(fields->>'CAD Territory',''),'invoices',invoices) order by customer_id),'[]'::jsonb))
  into result from grouped;
  return result;
end $slice$;
revoke all on function public.eva_receivables_slice(uuid,text,boolean) from public,anon;
grant execute on function public.eva_receivables_slice(uuid,text,boolean) to authenticated;
create or replace function public.eva_receivables_portfolio(c uuid) returns jsonb language plpgsql stable security definer set search_path='' set statement_timeout='5s' as $legacy$
declare a jsonb; b jsonb;
begin
 a:=public.eva_receivables_slice(c,null,false);
 while a->>'next' is not null loop
 b:=public.eva_receivables_slice(c,a->>'next',false);
 if b->>'updated' is distinct from a->>'updated' then raise exception 'Changed receipt';end if;
 a:=a||jsonb_build_object('customers',(a->'customers')||(b->'customers'),'next',b->'next');
 end loop;
 return a-'next'-'summary';
end $legacy$;
create or replace function public.eva_seller_payment_scores(c uuid,customers text[]) returns jsonb language sql stable security definer set search_path='' as $score$
 with viewer as materialized (select * from private.eva_client_scope(c) where portfolio and cardinality(customers) between 1 and 26)
 select jsonb_build_object('bands',(select rules->'bands' from private.eva_intelligence_policies where company_id=c and model='financial' and version=3),
 'scores',jsonb_object_agg(x.internal_id,b.metrics->'payment_score'))
 from viewer join public.customers x on x.company_id=c and x.internal_id=any(customers) and x.location_key=any(viewer.locations) and x.sales_rep_key=viewer.rep
 join private.eva_behavior_cache b on b.company_id=c and b.customer_id=x.internal_id
 where (b.metrics->>'sample')::int>=3 and b.metrics->>'payment_score' is not null
$score$;
revoke all on function public.eva_seller_payment_scores(uuid,text[]) from public,anon;
grant execute on function public.eva_seller_payment_scores(uuid,text[]) to authenticated;
update private.eva_ui205_restore set installed=md5(pg_get_functiondef(signature::regprocedure));
update private.eva_projection_guard_contract set fingerprint=md5(replace(pg_get_functiondef(signature::regprocedure),chr(13),'')) where signature='public.eva_receivables_portfolio(uuid)';
notify pgrst,'reload schema';
commit;