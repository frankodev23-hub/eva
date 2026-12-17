-- Stop the new extension first. Revert before activation only.
begin;
set local lock_timeout='2s';
do $undo$
begin
 if to_regclass('private.eva_release_204') is not null then raise exception 'Use scripts/eva-release.mjs database-204 revert'; end if;
 if exists(select from private.eva_intelligence_snapshots where model='financial' and basis->>'payment_behavior_version'='4')
 then raise exception 'Method 4 snapshots exist. Preserve history and coordinate a policy rollback.'; end if;
 if to_regclass('private.eva_behavior_worker_backup') is not null then
   execute (select original from private.eva_behavior_worker_backup);
 end if;
 if to_regclass('private.eva_queue_resume_backup') is not null then
   execute (select original from private.eva_queue_resume_backup);
 end if;
 execute (select original from private.eva_behavior_reader_backup);
end $undo$;
drop function if exists private.eva_behavior_weighted(jsonb,int,int,numeric,int,jsonb);
drop function private.eva_behavior_detail(uuid,text);
drop function public.eva_score_preview_refresh(uuid,uuid);
drop function private.eva_behavior_batch(uuid,text[],boolean);
drop function private.eva_payment_inputs(uuid);
drop function private.eva_payment_policy();
-- Preserve original_source_run_id for audit even after rollback.
drop table if exists private.eva_queue_resume_backup;
drop table if exists private.eva_behavior_worker_backup;
drop table private.eva_behavior_reader_backup,private.eva_behavior_cache,private.eva_behavior_checkpoint;
commit;
