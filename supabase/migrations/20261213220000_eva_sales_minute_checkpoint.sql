begin;
set local lock_timeout='2s';

-- An administrative opt-in after HTTP/CSV parity is documented. Empty on installation.
create table eva_compact.sales_minute_profile (
  company_id uuid primary key references public.companies(id),
  http jsonb not null check(jsonb_typeof(http)='object' and http ?& array['fromKey','toKey','format']),
  certified_at timestamptz not null,
  evidence_sha256 text not null check(evidence_sha256 ~ '^[0-9a-f]{64}$'),
  enabled boolean not null default false,
  covered_to timestamptz,
  run_id uuid,
  deferred_at timestamptz
);
alter table eva_compact.sales_minute_profile enable row level security;
revoke all on eva_compact.sales_minute_profile from public,anon,authenticated,service_role;

create function eva_compact.sales_minute_plan(target_company uuid,opened timestamptz)
returns jsonb language plpgsql set search_path='' as $$
declare
  daily jsonb := eva_compact.sales_live_plan(target_company,opened);
  today date := (opened at time zone 'America/New_York')::date;
  midnight timestamptz := (today::timestamp at time zone 'America/New_York');
  next_midnight timestamptz := ((today+1)::timestamp at time zone 'America/New_York');
  profile eva_compact.sales_minute_profile%rowtype;
  checkpoint eva_compact.sales_live_checkpoint%rowtype;
  cursor_at timestamptz;
  lo timestamptz;
  hi timestamptz;
begin
  select * into profile from eva_compact.sales_minute_profile where company_id=target_company and enabled;
  if not found or next_midnight-midnight<>interval '24 hours' then return daily; end if;
  select * into checkpoint from eva_compact.sales_live_checkpoint where company_id=target_company;
  if not found or daily->>'mode' is distinct from 'modified' or (daily->>'from')::date<>today
    or checkpoint.modified_day<>today or checkpoint.baseline_day is distinct from today
    or checkpoint.observed_at<opened-interval '30 minutes'
    or checkpoint.observed_at<=profile.deferred_at then
    return daily;
  end if;
  cursor_at := greatest(midnight,date_trunc('minute',checkpoint.observed_at)-interval '1 minute',profile.covered_to);
  lo := greatest(midnight,cursor_at-interval '2 minutes');
  hi := least(date_trunc('minute',opened)-interval '1 minute',cursor_at+interval '10 minutes');
  if hi<=cursor_at then
    return daily||jsonb_build_object('wait',true);
  end if;
  return daily||jsonb_build_object('minute',jsonb_build_object(
    'day',today,'lo',lo,'hi',hi,'fromTime',to_char(lo at time zone 'America/New_York','HH24:MI'),
    'toTime',to_char(hi at time zone 'America/New_York','HH24:MI'),'http',profile.http));
end $$;

create or replace function public.eva_sales_live_window(target_company uuid)
returns jsonb language sql security definer set search_path='' as $$
  select eva_compact.sales_minute_plan(target_company,clock_timestamp())
$$;

create function public.eva_sales_minute_defer(target_company uuid,holder uuid)
returns void language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
begin
  perform public.ev_stage_authorize(target_company);
  perform 1 from eva_sync.scheduler_pilot where company_id=target_company and lease_id=holder
    and expires_at>clock_timestamp() for update;
  if not found then raise exception 'Turno comercial inválido'; end if;
  update eva_compact.sales_minute_profile set deferred_at=clock_timestamp() where company_id=target_company and enabled;
end $$;

create function public.eva_sales_minute_publish(target_company uuid,holder uuid,target_run uuid,observed_day date,opened_at timestamptz)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare
  profile eva_compact.sales_minute_profile%rowtype;
  minute_window jsonb;
  lo timestamp;
  hi timestamp;
  output jsonb;
begin
  perform public.ev_stage_authorize(target_company);
  perform 1 from eva_sync.scheduler_pilot where company_id=target_company and lease_id=holder
    and expires_at>clock_timestamp() for update;
  if not found then raise exception 'Turno comercial inválido'; end if;
  perform pg_advisory_xact_lock(816203001);
  select * into strict profile from eva_compact.sales_minute_profile where company_id=target_company and enabled for update;
  if profile.run_id=target_run then return jsonb_build_object('documents',0,'reused',true); end if;
  if opened_at is null or opened_at>clock_timestamp() or opened_at<clock_timestamp()-interval '10 minutes'
    then raise exception 'Observación fuera de plazo'; end if;
  minute_window := eva_compact.sales_minute_plan(target_company,opened_at)->'minute';
  if minute_window is null or observed_day is distinct from (minute_window->>'day')::date
    or not exists(select from eva_sync.sync_runs r join eva_sync.sync_jobs j on (j.company_id,j.id)=(r.company_id,r.job_id)
      where r.company_id=target_company and r.id=target_run and r.source='salesDetails' and r.status='validated'
        and r.started_at>=opened_at and j.mode='modified' and j.date_from=observed_day and j.date_to=observed_day) then
    raise exception 'Captura fuera de la ventana por minuto';
  end if;
  lo := (minute_window->>'lo')::timestamptz at time zone 'America/New_York';
  hi := (minute_window->>'hi')::timestamptz at time zone 'America/New_York';
  if exists(select from eva_sync.staging_rows s where (s.company_id,s.run_id)=(target_company,target_run)
    and not coalesce(eva_sync.ev_modified(s.payload->>'last_modified_at')>=lo
      and eva_sync.ev_modified(s.payload->>'last_modified_at')<hi,false)) then
    raise exception 'Marca fuera de la ventana por minuto';
  end if;
  -- Daily publication retains its dual-capture confirmation for missing line keys.
  if exists(
    with captured as materialized (
      select (s.payload->>'internal_id')::bigint doc,array_agg((s.payload->>'line_unique_key')::bigint) keys
      from eva_sync.staging_rows s where (s.company_id,s.run_id)=(target_company,target_run) group by 1
    )
    select from captured c join eva_compact.sales_details_line l on l.company_id=target_company and l.doc=c.doc
    where not (l.line=any(c.keys))
  ) then
    perform public.eva_sales_minute_defer(target_company,holder);
    return jsonb_build_object('documents',0,'daily_required',true);
  end if;
  output := eva_compact.apply_staged_sales(target_company,target_run,observed_day,observed_day,true,opened_at);
  perform eva_compact.refresh_sales_live_index(target_company,
    array(select v::date from jsonb_array_elements_text(output->'affected') v),
    array(select v::date from jsonb_array_elements_text(output->'months') v));
  update eva_compact.sales_minute_profile set covered_to=(minute_window->>'hi')::timestamptz,run_id=target_run
    where company_id=target_company;
  delete from eva_sync.staging_rows where company_id=target_company and run_id=target_run;
  return output;
end $$;

revoke all on function eva_compact.sales_minute_plan(uuid,timestamptz),
  public.eva_sales_minute_publish(uuid,uuid,uuid,date,timestamptz),public.eva_sales_minute_defer(uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.eva_sales_minute_publish(uuid,uuid,uuid,date,timestamptz),
  public.eva_sales_minute_defer(uuid,uuid) to authenticated;
commit;
