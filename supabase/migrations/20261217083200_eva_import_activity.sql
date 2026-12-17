begin;
create or replace function public.eva_import_activity(target_company uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 perform public.ev_stage_authorize(target_company);
 if public.eva_admin_can_view_sync(target_company) is not true then
   raise exception 'Acceso administrativo requerido' using errcode='42501';
 end if;
 with activity as (
  select date_trunc('hour',finished_at at time zone 'America/New_York') h,
    count(*) filter(where status in ('validated','historical_loaded')) ok,
    count(*) filter(where status='failed') errors,
    sum(received_rows) filter(where status in ('validated','historical_loaded')) records,
    sum(bytes) filter(where status in ('validated','historical_loaded')) volume
  from eva_sync.sync_runs
  where company_id=target_company and finished_at >= (((now() at time zone 'America/New_York')::date-6)::timestamp at time zone 'America/New_York')
    and finished_at<=now()
  group by 1
 )
 select coalesce(jsonb_agg(to_jsonb(a) order by h),'[]'::jsonb) into result from activity a;
 return result;
end
$$;
revoke all on function public.eva_import_activity(uuid) from public,anon;
grant execute on function public.eva_import_activity(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
