begin read only;
do $verify$
begin
  if (select count(*) from private.eva_employee_access_rollback where signature <> '@realtime') <> 10
    or not has_function_privilege('authenticated','public.share_customer_notification_once(uuid,text,text,timestamptz,text,text,uuid)','EXECUTE')
    or has_function_privilege('anon','public.share_customer_notification_once(uuid,text,text,timestamptz,text,text,uuid)','EXECUTE')
    or has_function_privilege('authenticated','private.eva_employee_permissions(uuid,uuid)','EXECUTE')
    or has_table_privilege('authenticated','public.customer_notifications','INSERT,UPDATE,DELETE')
    or not exists (select from pg_policies where schemaname = 'public' and tablename = 'customer_notifications'
      and policyname = 'eva_notification_recipient')
    or not (select relrowsecurity from pg_class where oid = 'public.customer_notifications'::regclass)
  then
    raise exception 'Employee ACL, notification policy, or rollback unexpectedly missing';
  end if;
end
$verify$;
rollback;
