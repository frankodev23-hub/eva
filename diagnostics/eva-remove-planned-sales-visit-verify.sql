begin;
do $$
begin
  if not has_function_privilege('authenticated','public.eva_remove_planned_sales_visit(uuid,date,uuid)','execute')
    or has_function_privilege('anon','public.eva_remove_planned_sales_visit(uuid,date,uuid)','execute') then
    raise exception 'Permisos inesperados en el RPC del rutero.';
  end if;
end $$;
rollback;