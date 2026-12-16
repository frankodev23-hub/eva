do $verify$
declare writer constant regprocedure:='private.eva_verified_invoice_settlements(uuid,text,date,date)';
begin
  if not exists(select from private.eva_settlement_decimal_rollback)
    or strpos(pg_get_functiondef(writer),'private.eva_settlement_amount')=0
    or has_function_privilege('anon',writer,'execute')
    or has_function_privilege('authenticated',writer,'execute')
    or has_function_privilege('service_role',writer,'execute')
    or exists(select from (values('.00',0::numeric),('.50',.50),('0.50',.50),('1,234.56',1234.56),
      ('-1,234.56',-1234.56),('-.50',-.50),('1,23.56',null),('N/A',null),('',null)) v(raw,expected)
      where private.eva_settlement_amount(raw) is distinct from expected)
  then raise exception 'Settlement decimal verification failed'; end if;
end
$verify$;
