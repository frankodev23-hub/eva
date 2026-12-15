begin read only;
do $$
declare name text;
begin
 foreach name in array array['eva_route_review_page(uuid,date,date,jsonb,integer)','eva_save_route_reviews(uuid,jsonb,uuid)',
  'eva_route_comment_list(uuid,date,text,text)','eva_route_comment_file(uuid,uuid,integer)',
  'eva_add_route_comment(uuid,date,text,text,text,jsonb,uuid)','eva_route_review_history(uuid,date,text,text)',
  'eva_route_review_customer(uuid,date,text,text[])','eva_route_driver_metadata(uuid,date,text,text)',
  'eva_save_route_driver_report(uuid,date,text,text,timestamptz,jsonb,uuid)'] loop
  if has_function_privilege('anon','public.'||name,'execute') or not has_function_privilege('authenticated','public.'||name,'execute')
    then raise exception 'Permiso inesperado: %',name; end if;
 end loop;
 if exists(select from pg_class where oid in ('private.eva_route_reviews'::regclass,'private.eva_route_comments'::regclass,
      'private.eva_route_comment_files'::regclass,'private.eva_route_driver_details'::regclass) and (not relrowsecurity
      or has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE')
      or has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE')))
   then raise exception 'Los datos de revisión deben estar protegidos por el RPC.'; end if;
 if has_table_privilege('authenticated','private.eva_route_activity','UPDATE,DELETE')
   or has_table_privilege('anon','private.eva_route_activity','UPDATE,DELETE')
   then raise exception 'La auditoría no admite modificaciones directas de usuarios operativos.'; end if;
end $$;
rollback;
