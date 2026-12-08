begin;
-- Bounded daily maintenance. Never shorten or steal a live scheduler lease.
create or replace function eva_sync.ev_daily_maintenance()
returns jsonb language plpgsql set search_path='' as $$
declare c record; result jsonb; outcomes jsonb := '[]'::jsonb;
begin
 for c in select distinct r.company_id from eva_sync.sync_runs r
 where r.status in ('failed','cancelled') and r.finished_at < clock_timestamp()-interval '7 days'
 and exists(select 1 from eva_sync.sync_batches b where b.company_id=r.company_id and b.run_id=r.id)
 order by r.company_id limit 20
 loop
  begin
   if exists(select 1 from eva_sync.scheduler_pilot l where l.company_id=c.company_id and l.expires_at>clock_timestamp()) then
    continue;
   end if;
   result := eva_sync.ev_cleanup_abandoned(c.company_id,false);
   outcomes := outcomes || jsonb_build_array(jsonb_build_object('company_id',c.company_id,'result',result));
  exception when others then
   outcomes := outcomes || jsonb_build_array(jsonb_build_object('company_id',c.company_id,'error_state',sqlstate));
  end;
 end loop;
 return outcomes;
end $$;
revoke all on function eva_sync.ev_daily_maintenance() from public,anon,authenticated,service_role;
-- Supabase Cron must already be enabled; do not install extensions implicitly.
do $$
begin
 if exists(select 1 from pg_extension where extname='pg_cron') and to_regnamespace('cron') is not null then
  perform cron.schedule('eva-ev-daily-maintenance','17 8 * * *','select eva_sync.ev_daily_maintenance();');
 else
  raise notice 'pg_cron no está habilitado; mantenimiento automático no programado';
 end if;
end $$;
commit;
