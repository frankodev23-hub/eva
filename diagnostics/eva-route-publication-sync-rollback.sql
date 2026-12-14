\set ON_ERROR_STOP on
begin;
set local lock_timeout='2s';
drop trigger eva_sync_route_publication on public.billing_route_folders;
drop trigger eva_protect_route_dispatch on private.eva_route_dispatch;
drop function private.eva_sync_route_publication();
drop function private.eva_protect_route_dispatch();
drop function private.eva_route_has_operations(uuid,date,text);
commit;
