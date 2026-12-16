begin;
set local lock_timeout='2s';
do $revert$
declare saved record;
begin
  if (select count(*) from private.eva_sales_verified_noop_rollback)<>2 then
    raise exception 'Missing sales no-op rollback definitions';
  end if;
  for saved in select definition from private.eva_sales_verified_noop_rollback loop
    execute saved.definition;
  end loop;
end
$revert$;
drop function private.eva_sales_same_published_capture(uuid,uuid,uuid);
drop table private.eva_sales_verified_noop_rollback;
notify pgrst,'reload schema';
commit;
