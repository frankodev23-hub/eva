do $$
declare legacy regprocedure:='public.eva_score_read(uuid,text,text,integer,text)'::regprocedure;
declare matrix regprocedure:='public.eva_commercial_matrix(uuid,text,text,integer,text)'::regprocedure;
begin
  if not has_function_privilege('authenticated',legacy,'execute')
     or not has_function_privilege('authenticated',matrix,'execute')
     or has_function_privilege('anon',legacy,'execute')
     or has_function_privilege('anon',matrix,'execute')
     or has_function_privilege('authenticated','private.eva_intelligence_customers(uuid,text)','execute')
     or position('private.eva_employee_customer_keys' in pg_get_functiondef(legacy))>0
     or (select count(*) from private.eva_intelligence_read_rollback)<>1 then
    raise exception 'Cambió el contrato de permisos o la consulta conserva el alcance por fila.';
  end if;
end $$;
