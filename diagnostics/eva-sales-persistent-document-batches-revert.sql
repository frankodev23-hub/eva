begin;
set local lock_timeout='2s';
do $revert$
declare saved record;
begin
  if (select count(*) from private.eva_sales_batch_rollback)<>2 then
    raise exception 'Missing sales batch rollback definitions';
  end if;
  for saved in select definition from private.eva_sales_batch_rollback loop
    execute saved.definition;
  end loop;
end
$revert$;
drop function public.eva_sales_prepare_batch(uuid,uuid,uuid,bigint,integer);
drop function private.eva_finish_sales_batch(uuid,uuid,text,bigint);
drop function private.eva_encode_sales_batch(uuid,bigint);
drop table private.eva_sales_batch_lines,private.eva_sales_batch_documents,
  private.eva_sales_batch_jobs,private.eva_sales_batch_rollback;
notify pgrst,'reload schema';
commit;
