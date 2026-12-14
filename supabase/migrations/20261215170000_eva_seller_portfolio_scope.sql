begin;
set local lock_timeout='2s';

create table private.eva_seller_portfolio_scope_rollback (
  signature text primary key,
  definition text not null
);
revoke all on private.eva_seller_portfolio_scope_rollback from public,anon,authenticated,service_role;

do $$
declare patch record; original text; updated text;
begin
  for patch in
    select * from (values
      ('private.eva_employee_customer_keys(uuid,uuid,text,text)',
        'p.sales_rep_key = eva_employee_customer_keys.sales_rep_key',
        'p.sales_rep_key = eva_employee_customer_keys.sales_rep_key and eva_employee_customer_keys.location_key = any(p.locations)'),
      ('private.seller_portfolio(uuid)',
        'and c.sales_rep_key=v.rep',
        'and c.sales_rep_key=v.rep and c.location_key=any(v.locations)'),
      ('public.customer_catalog_filter_options(uuid,boolean)',
        'c.sales_rep_key=viewer.rep',
        'c.sales_rep_key=viewer.rep and c.location_key=any(viewer.locations)'),
      ('public.customer_dashboard_counts(uuid,boolean)',
        'c.sales_rep_key=viewer.rep',
        'c.sales_rep_key=viewer.rep and c.location_key=any(viewer.locations)'),
      ('public.filtered_customer_catalog(uuid,text,integer,boolean,text,text,text,text)',
        'c.sales_rep_key=viewer.rep',
        'c.sales_rep_key=viewer.rep and c.location_key=any(viewer.locations)'),
      ('public.update_employee_with_locations(uuid,uuid,uuid,text,text,boolean,text[],uuid[],text[])',
        'additional_locations = private.resolve_additional_locations',
        'customer_location = case when nullif(btrim(target_location),'''') is not null and exists(
          select from public.company_roles r where r.company_id=target_company
            and (r.id=m.role_id or r.id=any(m.additional_role_ids)) and private.role_assignment(r.name)=''sales'')
          then private.resolve_customer_location(target_company,target_location,m.customer_location) else m.customer_location end,
         additional_locations = private.resolve_additional_locations')
    ) as patch(signature,anchor,replacement)
  loop
    original:=pg_get_functiondef(patch.signature::regprocedure);
    updated:=replace(original,patch.anchor,patch.replacement);
    if updated=original then raise exception 'Cambió la definición de %', patch.signature; end if;
    insert into private.eva_seller_portfolio_scope_rollback values(patch.signature,original);
    execute updated;
  end loop;
end $$;

create function public.eva_seller_sales_health(c uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('day',status.v->'day','current_covered',status.v->'current_covered',
    'data_version',md5(status.v->>'data_version'))
  from (select public.eva_sales_live_status(c) v) status where status.v is not null
$$;
revoke all on function public.eva_seller_sales_health(uuid) from public,anon,authenticated,service_role;
grant execute on function public.eva_seller_sales_health(uuid) to authenticated;

create function public.eva_seller_customer_metrics(c uuid, customers text[])
returns table(customer_id text, balance numeric, overdue numeric, invoice_count integer, credit numeric,
  credit_count integer, discount numeric, last_purchase date, followup_pending boolean)
language sql stable security definer set search_path='' set statement_timeout='3s' as $$
  with scope as materialized (
    select p.internal_id from private.seller_portfolio(c) p
    where cardinality(customers)<=26 and p.internal_id=any(customers)
  )
  select s.internal_id,eva_sync.ev_numeric(b.payload->>'balance'),eva_sync.ev_numeric(b.payload->>'overdue_balance'),
    f.invoice_count,f.credit,f.credit_count,d.discount_percent,purchased.last_purchase,
    exists(select from public.customer_followups followup where
      (followup.company_id,followup.internal_id,followup.author_id)=(c,s.internal_id,auth.uid())
      and followup.completed_at is null and followup.due_at is not null)
  from scope s
  left join eva_sync.customer_balances b on (b.company_id,b.customer_id)=(c,s.internal_id)
  left join public.customer_eva_details d on (d.company_id,d.customer_id)=(c,s.internal_id)
  left join lateral (
    select max(jsonb_array_length(x.documents)) filter(where x.kind='invoices') invoice_count,
      max(jsonb_array_length(x.documents)) filter(where x.kind='credits') credit_count,
      case when count(*) filter(where x.kind='credits')>0
        then coalesce(sum(abs(eva_sync.ev_numeric(j.raw->>'cents'))) filter(where x.kind='credits'),0)/100 end credit
    from public.load_customer_financial_summary(c,s.internal_id) x
    left join lateral jsonb_array_elements(x.documents) j(raw) on true
  ) f on true
  left join lateral (
    select max(case when i.payload->>'transaction_date' ~ '^\d{4}-\d{2}-\d{2}$'
      then (i.payload->>'transaction_date')::date
      when i.payload->>'transaction_date' ~ '^\d{1,2}/\d{1,2}/\d{4}$'
      then to_date(i.payload->>'transaction_date','MM/DD/YYYY') end) last_purchase from eva_sync.invoices i
    where i.company_id=c and i.payload->>'customer_id'=s.internal_id
  ) purchased on true
$$;
revoke all on function public.eva_seller_customer_metrics(uuid,text[]) from public,anon,authenticated,service_role;
grant execute on function public.eva_seller_customer_metrics(uuid,text[]) to authenticated;
notify pgrst,'reload schema';
commit;
