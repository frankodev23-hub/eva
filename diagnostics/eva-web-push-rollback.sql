\set ON_ERROR_STOP on
begin;
set local lock_timeout='2s';
drop trigger eva_push_queue_route on private.eva_route_notices;
drop trigger eva_push_queue_followup on public.customer_notifications;
drop function public.eva_push_test(text);
drop function public.eva_push_status(text);
drop function public.eva_push_unregister(text);
drop function public.eva_push_register(text,text,text);
drop function public.eva_push_claim(text);
drop function public.eva_push_finish(text,uuid,uuid,text);
drop function private.eva_push_authorized(private.eva_push_jobs);
drop function private.eva_push_worker_allowed(text);
drop function private.eva_push_queue_followup();
drop function private.eva_push_queue_route();
drop table private.eva_push_jobs,private.eva_push_devices,private.eva_push_worker_config;
commit;
