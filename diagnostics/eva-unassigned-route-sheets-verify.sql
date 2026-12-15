do $$
declare f regprocedure:='public.eva_unassigned_route_sheet_page(uuid,date,date,integer)'::regprocedure;
begin
  if not has_function_privilege('authenticated',f,'execute')
     or has_function_privilege('anon',f,'execute')
     or has_function_privilege('service_role',f,'execute')
     or position('x.location_key=any(v.locations)' in pg_get_functiondef(f))=0 then
    raise exception 'Unexpected unassigned route visibility';
  end if;
end $$;
