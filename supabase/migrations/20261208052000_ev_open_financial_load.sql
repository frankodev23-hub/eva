begin;
create or replace function public.ev_open_financial_begin(target_company uuid,target_source text,total_rows integer,manifest text,holder uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r eva_sync.sync_runs%rowtype; j uuid; rid uuid;
begin
 perform public.ev_stage_authorize(target_company);
 if target_source not in ('invoices','creditMemos') or total_rows is null or total_rows not between 1 and 30000 or manifest is null or manifest !~ '^[0-9a-f]{64}$' then raise exception 'Captura financiera inválida'; end if;
 perform 1 from eva_sync.scheduler_pilot where company_id=target_company and lease_id=holder and expires_at>clock_timestamp() for update;
 if not found then raise exception 'Turno vencido'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target_company::text||':'||target_source,0));
 select x.* into r from eva_sync.sync_runs x where x.company_id=target_company and x.source=target_source and x.status='running' for update;
 if found then
  if not exists(select 1 from eva_sync.sync_jobs q where q.company_id=target_company and q.id=r.job_id and q.mode='all') then raise exception 'Otra captura activa'; end if;
  if r.stage_manifest=manifest and r.expected_rows=total_rows then return jsonb_build_object('run_id',r.id); end if;
  update eva_sync.sync_runs set status='cancelled',finished_at=now() where company_id=target_company and id=r.id;
  update eva_sync.sync_jobs set status='cancelled' where company_id=target_company and id=r.job_id;
 end if;
 insert into eva_sync.sync_jobs(company_id,source,mode,status) values(target_company,target_source,'all','running') returning id into j;
 insert into eva_sync.sync_runs(company_id,job_id,source,expected_rows,received_rows,stage_manifest) values(target_company,j,target_source,total_rows,0,manifest) returning id into rid;
 return jsonb_build_object('run_id',rid);
end $$;
create or replace function public.ev_open_financial_publish(target_company uuid,target_source text,target_run uuid,holder uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 perform public.ev_stage_authorize(target_company);
 if target_source not in ('invoices','creditMemos') then raise exception 'Fuente inválida'; end if;
 perform 1 from eva_sync.scheduler_pilot where company_id=target_company and lease_id=holder and expires_at>clock_timestamp() for update;
 if not found then raise exception 'Turno vencido'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target_company::text||':'||target_source,0));
 if not exists(select 1 from eva_sync.sync_runs r join eva_sync.sync_jobs j on j.company_id=r.company_id and j.id=r.job_id where r.company_id=target_company and r.id=target_run and r.source=target_source and j.mode='all' and r.status='validated') then raise exception 'Captura no validada'; end if;
 result:=public.ev_publish_pilot(target_company,target_source,target_run,holder);
 update eva_sync.sync_runs set status='published' where company_id=target_company and id=target_run;
 delete from eva_sync.staging_rows where company_id=target_company and run_id=target_run;
 return result;
end $$;
revoke all on function public.ev_open_financial_begin(uuid,text,integer,text,uuid),public.ev_open_financial_publish(uuid,text,uuid,uuid) from public,anon,authenticated;
grant execute on function public.ev_open_financial_begin(uuid,text,integer,text,uuid),public.ev_open_financial_publish(uuid,text,uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
