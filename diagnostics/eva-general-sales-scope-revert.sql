begin;
set local lock_timeout='2s';
do $restore$
declare item record;
begin
 for item in select * from private.eva_general_sales_rollback loop
  if pg_get_functiondef(item.signature::regprocedure) is distinct from item.installed then
   raise exception 'La función cambió después de instalar: %',item.signature;
  end if;
  execute item.original;
 end loop;
end $restore$;
drop function private.general_sales_invoice(jsonb),private.general_sales_location_allowed(uuid,text),private.general_sales_locations(uuid);
drop table private.eva_general_sales_rollback;
notify pgrst,'reload schema';
commit;
