begin;
set local lock_timeout='2s';
do $$
declare item record;
begin
  for item in select definition from private.eva_sales_location_alias_rollback order by signature
  loop execute item.definition; end loop;
end $$;
drop function eva_compact.eva_report_filter(jsonb,jsonb,uuid),private.eva_sales_location_keys(uuid,text[]);
drop table private.eva_sales_location_alias_rollback;
notify pgrst,'reload schema';
commit;
