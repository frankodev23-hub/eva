begin;
set local lock_timeout='2s';
do $rollback$
declare
  saved record;
begin
  if (select count(*) from private.eva_sales_encoder_rollback)<>2 then
    raise exception 'Missing sales encoder rollback definitions';
  end if;
  for saved in select definition from private.eva_sales_encoder_rollback loop
    execute saved.definition;
  end loop;
end
$rollback$;
drop table private.eva_sales_encoder_rollback;
commit;
