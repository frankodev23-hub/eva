begin;
-- Administrative, bounded cleanup: only cancelled/failed staging, never validated captures.
create or replace function eva_sync.ev_cleanup_abandoned(target_company uuid, dry_run boolean default true)
returns jsonb language plpgsql set search_path='' as $$
declare r record; n bigint; removed bigint:=0; candidates bigint:=0; batches bigint:=0;
begin
 if target_company is null or dry_run is null then raise exception 'Parámetros inválidos'; end if;
 -- Do not contend with a scheduler lease. Lock the company row only if present.
 perform 1 from eva_sync.scheduler_pilot where company_id=target_company for update;
 if exists(select 1 from eva_sync.scheduler_pilot where company_id=target_company and expires_at>clock_timestamp()) then raise exception 'Programador ocupado'; end if;
 for r in select sr.id from eva_sync.sync_runs sr where sr.company_id=target_company and status in ('cancelled','failed') and finished_at<clock_timestamp()-interval '7 days' and exists(select 1 from eva_sync.sync_batches b where b.company_id=target_company and b.run_id=sr.id) order by finished_at limit 1 for update skip locked loop
  select count(*) into n from eva_sync.staging_rows where company_id=target_company and run_id=r.id;
  candidates:=candidates+n;
  if not dry_run then
   delete from eva_sync.staging_rows where company_id=target_company and run_id=r.id;
   get diagnostics removed=row_count;
   delete from eva_sync.sync_batches where company_id=target_company and run_id=r.id;
   get diagnostics batches=row_count;
  end if;
 end loop;
 return jsonb_build_object('dry_run',dry_run,'candidate_rows',candidates,'removed_rows',removed,'removed_batches',batches);
end $$;
revoke all on function eva_sync.ev_cleanup_abandoned(uuid,boolean) from public,anon,authenticated,service_role;
commit;
