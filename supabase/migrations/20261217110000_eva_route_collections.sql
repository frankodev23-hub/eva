begin;
create or replace function public.eva_route_collections(c uuid,d date,s text)
returns jsonb language sql stable security definer set search_path='' as $$
with scope as materialized (
 select distinct on (r.row_key) r.row_key,r.invoice,r.customer from public.driver_route_day(c,d) r
 where r.sheet_id=s and exists(select from private.eva_employee_permissions(c,auth.uid()) p where p.workspace='driver')
), entries as (
 select 'stop:'||r.row_key id,r.customer,r.invoice document,r.payment method,
 round(r.amount*100)::bigint cents,r.updated_at registered,m.check_number cheque,coalesce(m.reference,r.payment_reference) reference
 from scope a join public.driver_delivery_results r on
 (r.company_id,r.delivery_day,r.sheet_id,r.row_key,r.invoice,r.driver_id)=(c,d,s,a.row_key,a.invoice,auth.uid())
 left join private.eva_route_driver_details m on
 (m.company_id,m.day,m.sheet_id,m.row_key,m.driver_id,m.invoice,m.report_version)=(c,d,s,r.row_key,r.driver_id,r.invoice,r.updated_at)
 where r.amount>0 and r.payment in ('cash','check','transfer','other')
 and (m.payment_state is null or m.payment_state in ('paid','part_paid'))
 union all
 select 'extra:'||e.id,a.customer,
 (select string_agg(x.invoice_number,', ' order by x.invoice_number) from private.eva_driver_extra_allocations x where x.company_id=c and x.receipt_id=e.id),
 e.method,e.total_cents,e.reported_at,e.check_number,e.reference
 from private.eva_driver_extra_receipts e join scope a on a.row_key=e.row_key
 where (e.company_id,e.day,e.sheet_id,e.driver_id)=(c,d,s,auth.uid()) and e.state<>'rejected'
)
select case when exists(select from scope) then coalesce(jsonb_agg(to_jsonb(entries) order by registered,id),'[]'::jsonb) end from entries
$$;
revoke all on function public.eva_route_collections(uuid,date,text) from public,anon;
grant execute on function public.eva_route_collections(uuid,date,text) to authenticated;
notify pgrst,'reload schema';
commit;