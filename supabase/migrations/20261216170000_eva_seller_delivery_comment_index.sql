begin;
create function public.eva_seller_delivery_comment_index(c uuid,d date)
returns table(sheet_id text,document text)
language sql stable security definer set search_path='' set statement_timeout='3s' as $$
  with viewer as materialized (
    select p.* from private.eva_employee_permissions(c,auth.uid()) p
    where p.sales_rep_key is not null and cardinality(p.locations)>0 and exists(
      select from public.company_members m join public.company_roles role on role.company_id=m.company_id
        and (role.id=m.role_id or role.id=any(m.additional_role_ids))
      where (m.company_id,m.user_id)=(c,auth.uid()) and m.active and private.role_assignment(role.name)='sales')
  )
  select distinct x.sheet_id,x.invoice
  from viewer v
  join private.eva_route_comments x on (x.company_id,x.day)=(c,d)
  join public.customers customer on (customer.company_id,customer.internal_id)=(c,x.customer_id)
    and customer.sales_rep_key=v.sales_rep_key and customer.location_key=any(v.locations)
  where d between (now() at time zone 'America/New_York')::date-31 and (now() at time zone 'America/New_York')::date+31
    and private.eva_route_comment_read(c,d,x.sheet_id,x.row_key,x.customer_id,x.invoice)
$$;
revoke all on function public.eva_seller_delivery_comment_index(uuid,date) from public,anon,authenticated,service_role;
grant execute on function public.eva_seller_delivery_comment_index(uuid,date) to authenticated;
notify pgrst,'reload schema';
commit;
