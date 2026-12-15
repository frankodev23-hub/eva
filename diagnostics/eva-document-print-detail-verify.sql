begin read only;
do $$
begin
  if to_regprocedure('public.eva_exact_document_detail(uuid,text,text,text,text)') is null
     or not has_function_privilege('authenticated','public.eva_document_print_detail(uuid,text,text,text,text)','execute')
     or has_function_privilege('anon','public.eva_document_print_detail(uuid,text,text,text,text)','execute')
     or public.eva_document_print_detail('00000000-0000-0000-0000-000000000000','INV1','general','1','invoice') is not null
  then raise exception 'Unexpected document detail contract or permissions'; end if;
end $$;
rollback;
