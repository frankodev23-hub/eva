do $$
declare f regprocedure:='public.eva_seller_delivery_comment_index(uuid,date)'::regprocedure;
begin
  if not has_function_privilege('authenticated',f,'EXECUTE')
     or has_function_privilege('anon',f,'EXECUTE')
     or has_function_privilege('service_role',f,'EXECUTE')
     or position('private.eva_route_comment_read(' in pg_get_functiondef(f))=0 then
    raise exception 'Unexpected seller comment visibility';
  end if;
end $$;
