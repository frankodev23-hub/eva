begin;
create or replace function public.ev_stage_begin_window(target_company uuid,target_source text,target_mode text,total_rows integer,manifest text, window_from date, window_to date) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s eva_sync.sync_sources%rowtype; r uuid; j uuid; prior eva_sync.sync_runs%rowtype;
begin
 perform public.ev_stage_authorize(target_company);
 select * into strict s from eva_sync.sync_sources where source=target_source;
 if (case when s.snapshot then target_mode is distinct from 'all' or window_from is not null or window_to is not null else target_mode is distinct from 'modified' or window_from is null or window_to is distinct from window_from or window_to > (clock_timestamp() at time zone 'America/New_York')::date end) or total_rows is null or total_rows not between 1 and 30000 or manifest is null or manifest !~ '^[0-9a-f]{64}$' then raise exception 'Solicitud inválida'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target_company::text||':'||target_source,0));
 select * into prior from eva_sync.sync_runs where company_id=target_company and source=target_source and status='running';
 if found then
  -- New capture gets a new run, including identical content.
  -- Preserve interrupted data for audit; never publish it.
  update eva_sync.sync_runs set status='cancelled',finished_at=now() where company_id=target_company and id=prior.id;
  update eva_sync.sync_jobs set status='cancelled' where company_id=target_company and id=prior.job_id;
 end if;
 insert into eva_sync.sync_jobs(company_id,source,mode,status,date_from,date_to) values(target_company,target_source,target_mode,'running',window_from,window_to) returning id into j;
 insert into eva_sync.sync_runs(company_id,job_id,source,expected_rows,received_rows,stage_manifest) values(target_company,j,target_source,total_rows,0,manifest) returning id into r;
 return jsonb_build_object('run_id',r);
end $$;
revoke all on function public.ev_stage_begin_window(uuid,text,text,integer,text,date,date) from public,anon,authenticated;
grant execute on function public.ev_stage_begin_window(uuid,text,text,integer,text,date,date) to authenticated;
create table eva_sync.recovery_pilot(company_id uuid not null,source text not null, last_closed_day date not null,run_id uuid not null,primary key(company_id,source),foreign key(company_id,run_id,source) references eva_sync.sync_runs(company_id,id,source));
alter table eva_sync.recovery_pilot enable row level security;
revoke all on eva_sync.recovery_pilot from public,anon,authenticated;
create function public.ev_recovery_window(target_company uuid,target_source text) returns jsonb language plpgsql security definer set search_path='' as $$
declare today date := (clock_timestamp() at time zone 'America/New_York')::date; d date; s eva_sync.sync_sources%rowtype;
begin
 perform public.ev_stage_authorize(target_company);
 select * into strict s from eva_sync.sync_sources where source=target_source;
 if s.snapshot then return jsonb_build_object('mode','all'); end if;
 select last_closed_day+1 into d from eva_sync.recovery_pilot where company_id=target_company and source=target_source;
 d:=least(coalesce(d,today-1),today);
 return jsonb_build_object('mode','modified','from',d,'to',d);
end $$;
create function public.ev_publish_recovery(target_company uuid,target_source text,target_run uuid,holder uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare j eva_sync.sync_jobs%rowtype; r eva_sync.sync_runs%rowtype; w jsonb; output jsonb;
begin
 perform public.ev_stage_authorize(target_company);
 perform 1 from eva_sync.scheduler_pilot where company_id=target_company and lease_id=holder and expires_at>clock_timestamp() for update;
 if not found then raise exception 'Turno vencido'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target_company::text||':'||target_source,0));
 select * into strict r from eva_sync.sync_runs where company_id=target_company and source=target_source and id=target_run;
 select * into strict j from eva_sync.sync_jobs where company_id=target_company and id=r.job_id;
 w:=public.ev_recovery_window(target_company,target_source);
 if j.mode is distinct from w->>'mode' or j.date_from is distinct from (w->>'from')::date or j.date_to is distinct from (w->>'to')::date then raise exception 'Ventana cambió; repetir descarga'; end if;
 if j.mode='modified' and exists(select 1 from eva_sync.staging_rows where company_id=target_company and run_id=target_run and (eva_sync.ev_modified(payload->>'last_modified_at') is null or eva_sync.ev_modified(payload->>'last_modified_at')::date is distinct from j.date_from)) then raise exception 'CSV fuera de ventana'; end if;
 output:=public.ev_publish_pilot(target_company,target_source,target_run,holder);
 if j.mode='modified' and j.date_to < (clock_timestamp() at time zone 'America/New_York')::date then
 insert into eva_sync.recovery_pilot values(target_company,target_source,j.date_to,target_run) on conflict(company_id,source) do update set last_closed_day=excluded.last_closed_day,run_id=excluded.run_id;
 end if;
 return output;
end $$;
revoke all on function public.ev_recovery_window(uuid,text),public.ev_publish_recovery(uuid,text,uuid,uuid) from public,anon,authenticated;
grant execute on function public.ev_recovery_window(uuid,text),public.ev_publish_recovery(uuid,text,uuid,uuid) to authenticated;
commit;
