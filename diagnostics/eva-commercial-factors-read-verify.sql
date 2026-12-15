do $$
declare target regprocedure:='public.eva_commercial_factors(uuid,text,timestamptz,integer)'::regprocedure;
begin
  if not has_function_privilege('authenticated',target,'execute')
     or has_function_privilege('anon',target,'execute')
     or has_function_privilege('service_role',target,'execute')
     or position('public.eva_commercial_read(c,array[customer])' in pg_get_functiondef(target))=0 then
    raise exception 'La consulta de factores no conserva el alcance autorizado de EVA Commercial.';
  end if;
end $$;
