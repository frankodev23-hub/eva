begin;
create or replace function public.eva_driver_inbox(c uuid, page_number integer default 0)
returns jsonb language sql stable security definer set search_path='' as $$
 with scoped as materialized (
  select n.id,n.day,n.route,n.stops,n.event,n.created_at,n.read_at
  from private.eva_route_notices n
  where n.company_id=c and n.recipient=auth.uid()
    and private.eva_has_driver_role(c,auth.uid())
    and exists(select from private.eva_employee_permissions(c,auth.uid()))
 ), page_rows as (
  select * from scoped order by id desc limit 40 offset greatest(0,least(page_number,100000))*40
 )
 select jsonb_build_object('unread',count(*) filter(where read_at is null),'total',count(*),
  'rows',coalesce((select jsonb_agg(p order by p.id desc) from page_rows p),'[]'::jsonb))
 from scoped
$$;
revoke all on function public.eva_driver_inbox(uuid,integer) from public,anon;
grant execute on function public.eva_driver_inbox(uuid,integer) to authenticated;
notify pgrst,'reload schema';
commit;
