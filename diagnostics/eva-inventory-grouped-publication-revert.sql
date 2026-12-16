begin;
set local lock_timeout='2s';
do $revert$
declare saved text;
begin
  select definition into strict saved from private.eva_inventory_grouped_rollback;
  execute saved;
  alter function public.eva_inventory_publish_complete(uuid,uuid,uuid,timestamptz,integer,text,jsonb)
    reset work_mem;
end
$revert$;
drop table private.eva_inventory_grouped_rollback;
notify pgrst,'reload schema';
commit;
