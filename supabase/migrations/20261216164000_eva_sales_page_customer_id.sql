begin;
set local lock_timeout='2s';

create table private.eva_sales_page_customer_id_rollback (definition text not null);
alter table private.eva_sales_page_customer_id_rollback enable row level security;
revoke all on private.eva_sales_page_customer_id_rollback from public,anon,authenticated,service_role;
insert into private.eva_sales_page_customer_id_rollback
select pg_get_functiondef('public.eva_sales_page(uuid,date,date,jsonb,text,integer)'::regprocedure);

create or replace function public.eva_sales_page(target_company uuid, first_day date, last_day date,
  filters jsonb, sort_by text, page_number integer)
returns jsonb
language sql stable security definer set search_path=''
as $$
  select coalesce(jsonb_agg(
    case when h.customer_id is not null
      then r.invoice || jsonb_build_object('customerId',h.customer_id::text)
      else r.invoice end
    order by r.ordinality),'[]'::jsonb)
  from eva_compact.eva_report_page_rows(target_company,greatest(first_day,date '2025-01-01'),
    last_day,filters,sort_by,page_number) with ordinality r
  left join eva_compact.sales_details_header h on h.company_id=target_company
    and h.doc=case when r.invoice->>'id' ~ '^[1-9][0-9]{0,17}$' then (r.invoice->>'id')::bigint end;
$$;

notify pgrst,'reload schema';
commit;
