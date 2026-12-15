begin;
drop function public.eva_score_read(uuid,text,text,integer,text),
  public.eva_score_enqueue(uuid,text,integer),public.eva_score_process(uuid,integer),
  private.eva_score_current_metrics(numeric,numeric,numeric,integer,boolean,boolean,jsonb);
-- Preserve policy versions, snapshots, current evaluations and queued work.
notify pgrst,'reload schema';
commit;
