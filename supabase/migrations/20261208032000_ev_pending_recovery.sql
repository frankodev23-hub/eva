begin;
-- Only the newest recent validated capture, never an already published capture.
create or replace function public.ev_pending_recovery(target_company uuid,target_source text,holder uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare r eva_sync.sync_runs%rowtype; j eva_sync.sync_jobs%rowtype; w jsonb;
begin
 perform public.ev_stage_authorize(target_company);
 perform 1 from eva_sync.scheduler_pilot where company_id=target_company and lease_id=holder and expires_at>clock_timestamp() for update;
 if not found then raise exception 'Turno vencido'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target_company::text||':'||target_source,0));
 w:=public.ev_recovery_window(target_company,target_source);
 if exists(select 1 from eva_sync.sync_runs where company_id=target_company and source=target_source and status='running') then return null; end if;
 select * into r from eva_sync.sync_runs where company_id=target_company and source=target_source order by started_at desc,id desc limit 1;
 if not found then return null; end if;
 if r.status<>'validated' or r.stage_manifest is null or r.expected_rows<=0 or r.started_at<clock_timestamp()-interval '5 minutes' then return null; end if;
 if exists(select 1 from eva_sync.publication_pilot p join eva_sync.sync_runs old on old.company_id=p.company_id and old.id=p.run_id where p.company_id=target_company and p.source=target_source and old.started_at>=r.started_at) then return null; end if;
 select * into strict j from eva_sync.sync_jobs where company_id=target_company and id=r.job_id;
 if j.mode is distinct from w->>'mode' or j.date_from is distinct from (w->>'from')::date or j.date_to is distinct from (w->>'to')::date then return null; end if;
 return r.id;
end $$;
revoke all on function public.ev_pending_recovery(uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.ev_pending_recovery(uuid,text,uuid) to authenticated;
commit;
