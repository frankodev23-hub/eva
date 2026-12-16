do $verify$
declare
  writer regprocedure:='private.eva_load_financial_history(uuid,text,date,date,text,timestamptz,integer,integer,text,text)';
begin
  if has_function_privilege('anon',writer,'execute') or has_function_privilege('authenticated',writer,'execute')
    or has_function_privilege('service_role',writer,'execute')
    or has_table_privilege('authenticated','private.eva_financial_backfill','select')
    or not (select relrowsecurity from pg_class where oid='private.eva_financial_backfill'::regclass) then
    raise exception 'Historical import permissions mismatch';
  end if;
end
$verify$;
