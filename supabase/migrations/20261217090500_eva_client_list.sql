begin;
create or replace function public.eva_client_list(target_company uuid,params jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 capture record;
 viewer record;
 bands jsonb;
 overdue_days int:=coalesce((params->>'days')::int,0);
 sort_key text:=params->>'sort';
 ascending boolean:=params->>'direction'='asc';
 needle text:=private.followup_name_key(left(coalesce(params->>'search',''),120));
 response jsonb;
begin
 select * into viewer from private.eva_client_scope(target_company);
 if not found then raise insufficient_privilege; end if;
 select rules->'bands' into bands from private.eva_intelligence_policies
   where company_id=target_company and model='financial' and version=3;
 select p.run_id into capture from eva_sync.publication_pilot p
   where p.company_id=target_company and p.source='openInvoices'
     and p.published_at between now()-interval '30 minutes' and now();
 if not found and (overdue_days>0 or sort_key='age') then
    raise exception 'Pendiente de actualización de facturas abiertas' using errcode='P0484';
 end if;
 with candidates as materialized (
   select x.internal_id,x.fields,
     case when needle='' then 1 else private.catalog_search_score(needle,x.internal_id,x.fields) end relevance
   from public.customers x where x.company_id=target_company
     and (not viewer.portfolio or (x.sales_rep_key=viewer.rep and x.location_key=any(viewer.locations)))
     and private.eva_listing_match(x.fields,coalesce((params->>'mask')::int,0),coalesce(params->>'status','all'))
     and (coalesce(params->>'location','')='' or btrim(x.fields->>'Customer Location')=params->>'location')
     and (coalesce(params->>'seller','')='' or btrim(x.fields->>'Sales Rep')=params->>'seller')
     and (coalesce(params->>'route','')='' or btrim(x.fields->>'CAD Territory')=params->>'route')
     and (coalesce(params->>'terms','')='' or btrim(x.fields->>'Terms')=params->>'terms')
     and (needle='' or viewer.portfolio or private.catalog_index_text(x.internal_id,x.fields) like '%'||needle||'%'
       or (length(needle)>=4 and private.catalog_index_text(x.internal_id,x.fields) operator(extensions.%>) needle))
 ), portfolio as materialized (
   select x.internal_id,x.fields,x.relevance from candidates x where x.relevance>=0.40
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
 ), rated as materialized (
   select x.*,l.n,l.cents,l.oldest,
     case when nullif(params->>'commercial','') is not null then (select z.score
      from private.eva_intelligence_snapshots z
      join private.eva_intelligence_policies p
        on (p.company_id,p.model,p.version)=(z.company_id,z.model,z.policy_version)
      where (z.company_id,z.model,z.customer_id)=(target_company,'commercial',x.internal_id)
        and p.approved_at<=now()
      order by z.evaluated_at desc,z.policy_version desc,z.source_run_id desc
      limit 1) end commercial,
     case when (b.metrics->>'sample')::int>=3 then (b.metrics->>'payment_score')::numeric end payment,
     lower(case sort_key when 'route' then x.fields->>'CAD Territory' when 'phone' then x.fields->>'Phone'
       when 'location' then x.fields->>'Customer Location' when 'salesrep' then x.fields->>'Sales Rep'
       when 'terms' then x.fields->>'Terms' when 'name' then coalesce(nullif(x.fields->>'Name',''),x.fields->>'Company Name') end) label
   from portfolio x left join late l using(internal_id)
   left join private.eva_behavior_cache b on b.company_id=target_company and b.customer_id=x.internal_id
   where overdue_days=0 or l.n>0
 ), filtered as materialized (
   select * from rated r where
    (coalesce(params->>'commercial','')='' or (params->>'commercial'='none' and r.commercial is null)
      or r.commercial between (params->>'low')::int and (params->>'high')::int)
    and (coalesce(params->>'payments','')='' or (params->>'payments'='none' and r.payment is null)
      or (select band->>2 from jsonb_array_elements(bands) band where (band->>0)::numeric<=r.payment order by (band->>0)::numeric desc limit 1)=params->>'payments')
 ), page_rows as materialized (
   select r.*,row_number() over w pos from filtered r
   window w as (order by case when sort_key<>'age' then r.relevance end desc,
    case when sort_key='age' and not ascending then r.oldest end asc nulls last,
    case when sort_key='age' and ascending then r.oldest end desc nulls last,
    case when sort_key='overdue' then coalesce(r.cents,0)*(case when ascending then 1 else -1 end) end,
    case when ascending then r.label end asc nulls last,case when not ascending then r.label end desc nulls last,r.internal_id)
   order by pos limit 26 offset greatest(0,least((params->>'page')::int,10000))*25
 ), observations as materialized (
   select x.*,private.eva_balance_observation(target_company,x.internal_id) obs,
     case when nullif(params->>'commercial','') is null then (select z.score
      from private.eva_intelligence_snapshots z
      join private.eva_intelligence_policies p
        on (p.company_id,p.model,p.version)=(z.company_id,z.model,z.policy_version)
      where (z.company_id,z.model,z.customer_id)=(target_company,'commercial',x.internal_id)
        and p.approved_at<=now()
      order by z.evaluated_at desc,z.policy_version desc,z.source_run_id desc
      limit 1) else x.commercial end score
   from page_rows x
 )
 select jsonb_build_object('total',(select count(*) from filtered),'bands',bands,'restricted',viewer.portfolio,
  'rows',coalesce(jsonb_agg(jsonb_build_object('internal_id',o.internal_id,
   'fields', (case when params->>'shared'='true' then jsonb_strip_nulls(jsonb_build_object(
     'Name',o.fields->'Name','Company Name',o.fields->'Company Name','CAD Territory',o.fields->'CAD Territory',
     'Customer Location',o.fields->'Customer Location','Phone',o.fields->'Phone','Terms',o.fields->'Terms','Sales Rep',o.fields->'Sales Rep'))
     else o.fields-'Balance' end)||jsonb_build_object('Balance',case when (o.obs->>'fresh')::boolean then o.obs->'value' end),
   'score',o.score,'payment',o.payment,'oldest_due',o.oldest,
   'overdue',case when (o.obs->>'fresh')::boolean then (o.obs->>'overdue')::numeric>0 end,
   'published',o.obs->'published') order by o.pos),'[]'::jsonb)) into response from observations o;
 return response;
end
$$;
revoke all on function public.eva_client_list(uuid,jsonb) from public,anon;
grant execute on function public.eva_client_list(uuid,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
