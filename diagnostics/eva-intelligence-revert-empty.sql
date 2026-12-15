begin;
set local lock_timeout='2s';
lock table private.eva_intelligence_policies,private.eva_intelligence_snapshots,
  private.eva_intelligence_queue,private.eva_intelligence_alerts,private.eva_commercial_runs in access exclusive mode;
do $$
begin
  if exists(select from private.eva_intelligence_policies) or
     exists(select from private.eva_intelligence_snapshots) or
     exists(select from private.eva_intelligence_queue) or
     exists(select from private.eva_intelligence_alerts) or exists(select from private.eva_commercial_runs) then
    raise exception 'Preserve populated storage. Disable future workers and readers without deleting history.';
  end if;
end $$;
drop function public.eva_commercial_history(uuid,text),public.eva_commercial_evaluate(uuid,date,integer,text),
  public.eva_commercial_activate(uuid),public.eva_commercial_read(uuid,text[]),private.eva_commercial_admin(uuid);
drop table private.eva_commercial_runs;
drop table private.eva_intelligence_alerts,private.eva_intelligence_queue,
  private.eva_intelligence_snapshots,private.eva_intelligence_policies;
commit;
