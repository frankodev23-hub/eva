begin;
-- Portfolio readers take the dedicated, restricted branch and return there.
-- The remaining rows already have one scope check for this user and company.
do $migration$
declare
  target regprocedure:='eva_compact.eva_report_rows(uuid,date,date)'::regprocedure;
  current_body text;
  definition text;
  old_predicate text:='where private.eva_client_document(target_company,r.invoice);';
  new_predicate text:='where s.portfolio is false or private.eva_client_document(target_company,r.invoice);';
begin
  select replace(prosrc,chr(13),''),pg_get_functiondef(oid)
    into current_body,definition from pg_proc where oid=target;
  if md5(replace(current_body,new_predicate,old_predicate))<>'7f52063dd753c78403abb95285b6560c' then
    raise exception 'La definición de permisos de ventas ha cambiado';
  end if;
  if position(old_predicate in current_body)>0 then
    execute replace(definition,old_predicate,new_predicate);
  end if;
end
$migration$;
commit;
