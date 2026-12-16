begin;
do $rollback$
declare ddl text;
begin
  for ddl in select definition from private.eva_billing_crew_rollback loop execute ddl; end loop;
end
$rollback$;
drop function public.eva_billing_driver_options(uuid);
drop function private.eva_billing_route_documents_exist(uuid,jsonb);
drop table private.eva_billing_crew_rollback;
notify pgrst,'reload schema';
commit;
