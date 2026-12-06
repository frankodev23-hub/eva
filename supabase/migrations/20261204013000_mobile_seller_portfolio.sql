begin;

-- Index only invoices with a known due date and a positive open balance.
create index if not exists eva_open_invoice_due_by_customer
  on public.eva_transaction_archive(company_id,(document->>'customerId'),(document->>'due'))
  where kind='invoice' and (document->>'balance')::bigint>0 and (document->>'due') ~ '^\d{4}-\d{2}-\d{2}$';
create index if not exists eva_open_invoice_due_by_name
  on public.eva_transaction_archive(company_id,(private.followup_name_key(document->>'customer')),(document->>'due'))
  where kind='invoice' and nullif(document->>'customerId','') is null
    and (document->>'balance')::bigint>0 and (document->>'due') ~ '^\d{4}-\d{2}-\d{2}$';

create or replace function public.seller_customer_catalog(target_company uuid,query_text text, page_number integer,
  filter_route text, filter_terms text, overdue_days integer)
returns table(internal_id text,fields jsonb,overdue_count integer,overdue_cents bigint,oldest_due text)
language sql stable security definer set search_path='' as $$
  with candidates as materialized (
    select p.*,private.followup_name_key(left(coalesce(query_text,''),120)) as needle
    from private.seller_portfolio(target_company) p
    where (coalesce(filter_route,'')='' or btrim(p.fields->>'CAD Territory')=filter_route)
      and (coalesce(filter_terms,'')='' or btrim(p.fields->>'Terms')=filter_terms)

  ), portfolio as materialized (
    select c.*,case when c.needle='' then 1 else private.catalog_search_score(c.needle,c.internal_id,c.fields) end score
    from candidates c where c.needle='' or private.catalog_search_score(c.needle,c.internal_id,c.fields)>=0.40
    order by score desc,c.internal_id
    limit case when coalesce(overdue_days,0)=0 then 26 end
    offset case when coalesce(overdue_days,0)=0 then greatest(0,least(page_number,10000))*25 else 0 end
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
  order by r.score desc,r.internal_id
  limit 26 offset case when coalesce(overdue_days,0)>0 then greatest(0,least(page_number,10000))*25 else 0 end
$$;

create function public.schedule_sales_route_customer(target_company uuid,target_customer text,target_day date)
returns void language plpgsql security definer set search_path='' as $$
begin
  if target_day is null then raise exception 'Selecciona la fecha de visita.'; end if;
  insert into public.sales_route_visits(company_id,visit_date,customer_id,customer_name,seller,location,route)
    select c.company_id,target_day,c.internal_id,coalesce(nullif(c.fields->>'Name',''),c.fields->>'Company Name',c.internal_id),
      c.fields->>'Sales Rep',c.fields->>'Customer Location',c.fields->>'CAD Territory'
    from public.customers c where c.company_id=target_company and c.internal_id=target_customer
      and nullif(btrim(c.fields->>'CAD Territory'),'') is not null
      and nullif(btrim(c.fields->>'Customer Location'),'') is not null
      and nullif(btrim(c.fields->>'Sales Rep'),'') is not null
      and private.sales_visit_access(target_company,c.fields->>'Sales Rep',c.fields->>'Customer Location',true)
    on conflict (company_id,visit_date,customer_id) do nothing;
  if not found and not exists (
    select 1 from public.sales_route_visits v join public.customers c
      on c.company_id=v.company_id and c.internal_id=v.customer_id
    where v.company_id=target_company and v.visit_date=target_day and v.customer_id=target_customer
      and private.sales_visit_access(target_company,c.fields->>'Sales Rep',c.fields->>'Customer Location',true)
  ) then raise exception 'El cliente necesita una ruta y una locación dentro de tu cartera.'; end if;
end
$$;
revoke all on function public.schedule_sales_route_customer(uuid,text,date) from public,anon,authenticated;
grant execute on function public.schedule_sales_route_customer(uuid,text,date) to authenticated;

commit;
