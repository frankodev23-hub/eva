\set ON_ERROR_STOP on
begin;
set local lock_timeout='2s';
drop trigger eva_sync_route_publication on public.billing_route_folders;
drop trigger eva_attach_pending_routes on public.driver_route_assignments;
do $$
declare saved record;
begin
  for saved in select definition from private.eva_billing_assignment_rollback loop
    execute saved.definition;
  end loop;
end $$;
create trigger eva_sync_route_publication after update or delete on public.billing_route_folders
for each row execute function private.eva_sync_route_publication();
drop function private.eva_attach_pending_routes();
drop function public.eva_driver_rep_contact(uuid,date,text,text);
drop function public.eva_save_rep_contact(uuid,text,text,text,text);
drop function public.eva_commercial_rep_directory(uuid);
drop function public.eva_read_route_notice(uuid,bigint);
drop function public.eva_route_notices(uuid);
drop function public.eva_capture_status(uuid);
drop function private.eva_queue_route_notice(uuid,uuid,date,jsonb,text);
drop function private.eva_route_documents_at(uuid,jsonb,text[]);
drop table private.eva_billing_assignment_rollback;
alter table private.eva_route_dispatch drop constraint eva_route_pending_resource;
commit;
