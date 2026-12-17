begin;
CREATE OR REPLACE FUNCTION private.eva_catalog_open_age(target_company uuid, query_text text, page_number integer, filter_route text, filter_terms text, overdue_days integer, exclude_mask integer, status_filter text, oldest_first boolean)
 RETURNS TABLE(internal_id text, fields jsonb, overdue_count integer, overdue_cents bigint, oldest_due text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare capture record;
begin
  select p.run_id into capture from eva_sync.publication_pilot p
    where p.company_id=target_company and p.source='openInvoices'
      and p.published_at between now()-interval '30 minutes' and now();
  if not found and (overdue_days>0 or oldest_first is not null) then
    raise exception 'Pendiente de actualización de facturas abiertas' using errcode='P0484';
  end if;
  return query
  with candidates as materialized (
    select p.*,private.followup_name_key(left(coalesce(query_text,''),120)) as needle
    from private.seller_portfolio(target_company) p
    where private.eva_listing_match(p.fields,exclude_mask,status_filter) and (coalesce(filter_route,'')='' or btrim(p.fields->>'CAD Territory')=filter_route)
      and (coalesce(filter_terms,'')='' or btrim(p.fields->>'Terms')=filter_terms)

  ), portfolio as materialized (
    select c.*,case when c.needle='' then 1 else private.catalog_search_score(c.needle,c.internal_id,c.fields) end score
    from candidates c where c.needle='' or private.catalog_search_score(c.needle,c.internal_id,c.fields)>=0.40
  ), open_items as materialized (
    select x.internal_id,private.eva_customer_history_date(i.payload->>'due_date') due,
      eva_sync.ev_numeric(i.payload->>'amount_remaining') balance
    from eva_sync.open_balance_seen s
    join eva_sync.invoices i on (i.company_id,i.internal_id)=(s.company_id,s.internal_id)
    join portfolio x on x.internal_id=i.payload->>'customer_id'
    where s.company_id=target_company and s.source='openInvoices' and s.last_seen_run=capture.run_id
      and private.eva_settlement_amount(s.amount_remaining)=private.eva_settlement_amount(i.payload->>'amount_remaining')
      and i.payload->>'currency'='USD'
      and lower(btrim(regexp_replace(coalesce(i.payload->>'status',''), '^.*:', ''))) in ('open','abierta','abierto','partially paid','parcialmente pagada')
      and not exists (select from eva_sync.document_exclusions e where e.company_id=target_company and e.document_type='invoice' and e.internal_id=i.internal_id)
  ), late as (
    select oi.internal_id,count(*)::int n,sum(round(oi.balance*100))::bigint cents,min(oi.due) oldest
    from open_items oi
    where oi.balance>0 and oi.due<=(now() at time zone 'America/New_York')::date-greatest(1,coalesce(overdue_days,1))
    group by oi.internal_id
  )
  select p.internal_id,p.fields,coalesce(l.n,0),coalesce(l.cents,0::bigint),l.oldest::text
  from portfolio p left join late l on l.internal_id=p.internal_id
  where coalesce(overdue_days,0)=0 or l.n>0
  order by case when oldest_first then l.oldest end asc nulls last,
           case when not oldest_first then l.oldest end desc nulls last,
           p.score desc,p.internal_id
  limit 26 offset greatest(0,least(page_number,10000))*25;
end
$function$;
revoke all on function private.eva_catalog_open_age(uuid,text,integer,text,text,integer,integer,text,boolean) from public,anon,authenticated;
CREATE OR REPLACE FUNCTION public.eva_catalog_seller(target_company uuid, query_text text, page_number integer, filter_route text, filter_terms text, overdue_days integer, exclude_mask integer, status_filter text)
 RETURNS TABLE(internal_id text, fields jsonb, overdue_count integer, overdue_cents bigint, oldest_due text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select * from private.eva_catalog_open_age($1,$2,$3,$4,$5,$6,$7,$8,null::boolean)
$function$;
CREATE OR REPLACE FUNCTION public.eva_catalog_seller_age(target_company uuid, query_text text, page_number integer, filter_route text, filter_terms text, overdue_days integer, exclude_mask integer, status_filter text, oldest_first boolean)
 RETURNS TABLE(internal_id text, fields jsonb, overdue_count integer, overdue_cents bigint, oldest_due text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select * from private.eva_catalog_open_age($1,$2,$3,$4,$5,$6,$7,$8,$9)
$function$;
notify pgrst,'reload schema';
commit;
