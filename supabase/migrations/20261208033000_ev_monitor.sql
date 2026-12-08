begin;
create or replace function public.ev_monitor(target_company uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 perform public.ev_stage_authorize(target_company);
 select jsonb_build_object('sources',coalesce(jsonb_agg(jsonb_build_object('source',s.source,'interval_minutes',s.interval_minutes,'published_at',p.published_at,'result',p.result,'latest_status',r.status,'latest_started',r.started_at,'latest_rows',r.received_rows,'closed_day',c.last_closed_day) order by s.source),'[]'::jsonb), 'lease_expires',(select expires_at from eva_sync.scheduler_pilot where company_id=target_company and expires_at>clock_timestamp()),'checked_at',clock_timestamp()) into result
 from eva_sync.sync_sources s
 left join eva_sync.publication_pilot p on p.company_id=target_company and p.source=s.source
 left join eva_sync.recovery_pilot c on c.company_id=target_company and c.source=s.source
 left join lateral (select status,started_at,received_rows from eva_sync.sync_runs where company_id=target_company and source=s.source order by started_at desc,id desc limit 1) r on true;
 return result;
end $$;
revoke all on function public.ev_monitor(uuid) from public,anon,authenticated;
grant execute on function public.ev_monitor(uuid) to authenticated;
commit;
