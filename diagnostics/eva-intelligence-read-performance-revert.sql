begin;
set local lock_timeout='2s';
do $$
declare original text;
begin
  select definition into strict original from private.eva_intelligence_read_rollback;
  execute original;
end $$;
drop function public.eva_commercial_matrix(uuid,text,text,integer,text);
drop function private.eva_intelligence_customers(uuid,text);
drop table private.eva_intelligence_read_rollback;
notify pgrst,'reload schema';
commit;
