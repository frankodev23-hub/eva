begin;
set local lock_timeout = '2s';
do $restore$
declare entry record;
begin
  for entry in select definition from private.eva_employee_access_rollback order by signature loop
    execute entry.definition;
  end loop;
end
$restore$;
drop policy eva_notification_recipient on public.customer_notifications;
revoke select on public.customer_notifications from authenticated;
drop function public.share_customer_notification_once(uuid,text,text,timestamptz,text,text,uuid);
drop function public.eva_mark_notification_read(uuid,uuid);
drop function public.eva_validate_route_export(uuid,jsonb);
drop function public.eva_save_sales_visit_once(uuid,text,date,text,text,numeric,text,boolean,jsonb,timestamptz,uuid);
drop function public.eva_record_driver_delivery_once(uuid,date,text,text,text,text,numeric,text,boolean,boolean,text,text,text,uuid);
drop function private.eva_claim_event(uuid,uuid,jsonb);
drop function private.eva_finish_event(uuid,uuid,integer);
drop function private.eva_notification_visible(uuid,uuid);
drop table private.eva_notification_requests;
drop function private.eva_employee_customer_access(uuid,text,uuid);
drop function private.eva_employee_customer_keys(uuid,uuid,text,text);
drop function private.eva_employee_permissions(uuid,uuid);
drop table private.eva_employee_access_rollback;
notify pgrst,'reload schema';
commit;
