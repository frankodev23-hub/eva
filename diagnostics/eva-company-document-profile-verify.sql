do $$
declare f regprocedure;
begin
  if not (select relrowsecurity from pg_class where oid='private.eva_company_document_profiles'::regclass)
     or has_table_privilege('authenticated','private.eva_company_document_profiles','SELECT,UPDATE,INSERT,DELETE')
     or has_table_privilege('anon','private.eva_company_document_profiles','SELECT,UPDATE,INSERT,DELETE') then
    raise exception 'Company profile storage is not private';
  end if;
  foreach f in array array['public.eva_company_document_profile(uuid)'::regprocedure,
    'public.eva_save_company_document_profile(uuid,jsonb,text,timestamptz)'::regprocedure,
    'public.eva_document_print_with_profile(uuid,text,text,text,text)'::regprocedure] loop
    if not has_function_privilege('authenticated',f,'execute')
       or has_function_privilege('anon',f,'execute')
       or has_function_privilege('service_role',f,'execute') then
      raise exception 'Unexpected document profile execute grants';
    end if;
  end loop;
end $$;
