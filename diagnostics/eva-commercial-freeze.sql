begin;
set local lock_timeout='2s';
revoke execute on function public.eva_commercial_activate(uuid),public.eva_commercial_evaluate(uuid,date,integer,text)
  from authenticated;
notify pgrst,'reload schema';
commit;
