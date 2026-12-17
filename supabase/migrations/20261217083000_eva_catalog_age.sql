begin;
CREATE OR REPLACE FUNCTION public.eva_catalog_seller_age(target_company uuid, query_text text, page_number integer, filter_route text, filter_terms text, overdue_days integer, exclude_mask integer, status_filter text, oldest_first boolean)
 RETURNS TABLE(internal_id text, fields jsonb, overdue_count integer, overdue_cents bigint, oldest_due text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with candidates as materialized (
    select p.*,private.followup_name_key(left(coalesce(query_text,''),120)) as needle
    from private.seller_portfolio(target_company) p
    where private.eva_listing_match(p.fields,exclude_mask,status_filter) and (coalesce(filter_route,'')='' or btrim(p.fields->>'CAD Territory')=filter_route)
      and (coalesce(filter_terms,'')='' or btrim(p.fields->>'Terms')=filter_terms)

  ), portfolio as materialized (
    select c.*,case when c.needle='' then 1 else private.catalog_search_score(c.needle,c.internal_id,c.fields) end score
    from candidates c where c.needle='' or private.catalog_search_score(c.needle,c.internal_id,c.fields)>=0.40
  ), cutoff as (
    select ((now() at time zone 'America/New_York')::date-greatest(1,coalesce(overdue_days,1)))::text due
  ), rows_with_balance as (
    select p.internal_id,p.fields,p.score,late.n,late.cents,late.oldest
    from portfolio p cross join cutoff
    cross join lateral (
      select count(*)::integer n,coalesce(sum(balance),0)::bigint cents,min(due) oldest
      from (
        select a.record_id,a.document->>'due' due,(a.document->>'balance')::bigint balance,a.document->>'status' status
        from public.eva_transaction_archive a
        where a.company_id=target_company and a.kind='invoice' and a.document->>'customerId'=p.internal_id
          and (a.document->>'balance')::bigint>0 and (a.document->>'due') ~ '^\d{4}-\d{2}-\d{2}$'
          and a.document->>'due'<=cutoff.due
        union all
        select distinct a.record_id,a.document->>'due',(a.document->>'balance')::bigint,a.document->>'status'
        from (select distinct key from unnest(array[private.followup_name_key(p.fields->>'Name'),
                    private.followup_name_key(p.fields->>'Company Name')]) k(key)) names
        join public.eva_transaction_archive a on a.company_id=target_company and a.kind='invoice'
          and nullif(a.document->>'customerId','') is null and private.followup_name_key(a.document->>'customer')=names.key
          and (a.document->>'balance')::bigint>0 and (a.document->>'due') ~ '^\d{4}-\d{2}-\d{2}$'
          and a.document->>'due'<=cutoff.due
        where nullif(names.key,'') is not null
          and not exists(select 1 from public.customers c where c.company_id=target_company and c.internal_id<>p.internal_id
            and (names.key=private.followup_name_key(c.fields->>'Name') or names.key=private.followup_name_key(c.fields->>'Company Name')))
      ) docs
      where btrim(regexp_replace(lower(coalesce(status,'')), '^.*:', '')) not in
        ('paid in full','fully applied','voided','pagada en su totalidad','pagado en su totalidad','aplicado en su totalidad')
    ) late
  )
  select r.internal_id,r.fields,r.n,r.cents,r.oldest
  from rows_with_balance r where coalesce(overdue_days,0)=0 or r.n>0
  order by case when oldest_first then r.oldest end asc nulls last,
           case when not oldest_first then r.oldest end desc nulls last, r.internal_id
  limit 26 offset greatest(0,least(page_number,10000))*25
$function$
;
CREATE OR REPLACE FUNCTION public.eva_catalog_payment_scores(c uuid, customers text[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 with viewer as materialized (select * from private.eva_client_scope(c) where cardinality(customers) between 1 and 26)
 select jsonb_build_object('bands',(select rules->'bands' from private.eva_intelligence_policies where company_id=c and model='financial' and version=3),
 'scores',jsonb_object_agg(x.internal_id,b.metrics->'payment_score'))
 from viewer join public.customers x on x.company_id=c and x.internal_id=any(customers) and (not viewer.portfolio or (x.location_key=any(viewer.locations) and x.sales_rep_key=viewer.rep))
 join private.eva_behavior_cache b on b.company_id=c and b.customer_id=x.internal_id
 where (b.metrics->>'sample')::int>=3 and b.metrics->>'payment_score' is not null
$function$
;
revoke all on function public.eva_catalog_seller_age(uuid,text,integer,text,text,integer,integer,text,boolean), public.eva_catalog_payment_scores(uuid,text[]) from public, anon;
grant execute on function public.eva_catalog_seller_age(uuid,text,integer,text,text,integer,integer,text,boolean), public.eva_catalog_payment_scores(uuid,text[]) to authenticated;
notify pgrst,'reload schema';
commit;
