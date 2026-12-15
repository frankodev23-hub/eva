begin;

create table private.eva_presence_sessions (
  company_id uuid not null,
  user_id uuid not null,
  tab_id uuid not null,
  last_seen timestamptz not null,
  last_active timestamptz,
  device text not null check (device in ('desktop','phone','tablet','unknown')),
  browser text not null check (browser in ('Chrome','Edge','Firefox','Safari','Other')),
  primary key (company_id,user_id,tab_id),
  foreign key (company_id,user_id) references public.company_members(company_id,user_id) on delete cascade
);
create index eva_presence_session_expiry on private.eva_presence_sessions(last_seen);

create table private.eva_presence_days (
  company_id uuid not null,
  user_id uuid not null,
  day date not null,
  primary key (company_id,day,user_id),
  foreign key (company_id,user_id) references public.company_members(company_id,user_id) on delete cascade
);
create index eva_presence_day_expiry on private.eva_presence_days(day);

alter table private.eva_presence_sessions enable row level security;
alter table private.eva_presence_days enable row level security;
revoke all on private.eva_presence_sessions, private.eva_presence_days from public,anon,authenticated,service_role;

create function private.eva_presence_can_list(topic text)
returns boolean language sql stable security definer set search_path='' as $$
  select case when topic ~ '^eva-presence:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    then coalesce(private.company_access(substring(topic from 14)::uuid) in ('owner','admin'),false)
    else false end
$$;
revoke all on function private.eva_presence_can_list(text) from public,anon,authenticated,service_role;
grant execute on function private.eva_presence_can_list(text) to authenticated;

create policy eva_presence_receive on realtime.messages for select to authenticated
  using (extension='broadcast' and private.eva_presence_can_list(realtime.topic()));
-- Prevent unrelated future permissive policies from exposing these topics.
create policy eva_presence_receive_guard on realtime.messages as restrictive for select to authenticated
  using ((coalesce(realtime.topic(),'') not like 'eva-presence:%' or private.eva_presence_can_list(realtime.topic()))
     and (coalesce(topic,'') not like 'eva-presence:%' or private.eva_presence_can_list(topic)));
create policy eva_presence_send_guard on realtime.messages as restrictive for insert to authenticated
  with check (coalesce(realtime.topic(),'') not like 'eva-presence:%' and coalesce(topic,'') not like 'eva-presence:%');

create function public.eva_presence_touch(c uuid, tab uuid, active_now boolean, device_kind text, browser_name text, closing boolean default false)
returns void language plpgsql security definer set search_path='' set lock_timeout='1s' set statement_timeout='3s' as $$
declare actor uuid:=auth.uid(); now_at timestamptz:=clock_timestamp(); previous private.eva_presence_sessions%rowtype;
begin
  if actor is null or private.company_access(c) is null then raise insufficient_privilege; end if;
  if tab is null then raise invalid_parameter_value; end if;
  perform pg_advisory_xact_lock(hashtextextended(c::text||':'||actor::text||':presence',0));
  select * into previous from private.eva_presence_sessions where (company_id,user_id,tab_id)=(c,actor,tab);
  if closing then
    update private.eva_presence_sessions set last_seen=least(last_seen,now_at-interval '5 minutes')
    where (company_id,user_id,tab_id)=(c,actor,tab) and last_seen>now_at-interval '5 minutes';
    if found then perform realtime.send('{}'::jsonb,'changed','eva-presence:'||c,true); end if;
    return;
  end if;
  if previous.last_seen>now_at-interval '120 seconds' then return; end if;
  if previous.tab_id is null and (select count(*) from private.eva_presence_sessions where company_id=c and user_id=actor)>=12 then
    delete from private.eva_presence_sessions where (company_id,user_id,tab_id)=(
      select company_id,user_id,tab_id from private.eva_presence_sessions where company_id=c and user_id=actor
      order by last_seen,tab_id limit 1);
  end if;
  insert into private.eva_presence_sessions as p values (c,actor,tab,now_at,case when active_now then now_at end,
    case when device_kind in ('desktop','phone','tablet') then device_kind else 'unknown' end,
    case when browser_name in ('Chrome','Edge','Firefox','Safari') then browser_name else 'Other' end)
  on conflict (company_id,user_id,tab_id) do update
    set last_seen=excluded.last_seen,last_active=coalesce(excluded.last_active,p.last_active);
  if previous.last_seen is null or (previous.last_seen at time zone 'America/New_York')::date
     is distinct from (now_at at time zone 'America/New_York')::date then
    insert into private.eva_presence_days values(c,actor,(now_at at time zone 'America/New_York')::date) on conflict do nothing;
  end if;
  if previous.last_seen is null or previous.last_seen<=now_at-interval '5 minutes'
    or (active_now and coalesce(previous.last_active, '-infinity'::timestamptz)<=now_at-interval '5 minutes') then
    perform realtime.send('{}'::jsonb,'changed','eva-presence:'||c,true);
  end if;
end $$;

create function public.eva_presence_directory(c uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not coalesce(private.company_access(c) in ('owner','admin'),false) then raise insufficient_privilege; end if;
  return (select jsonb_build_object('checkedAt',now(),'users',coalesce(jsonb_agg(to_jsonb(row) order by row.name,row.id),'[]'))
  from (
    select m.user_id as id,
      coalesce(nullif(btrim(u.raw_user_meta_data->>'full_name'),''),nullif(btrim(u.raw_user_meta_data->>'name'),''),'') name,
      r.name as role, m.customer_location as location, u.last_sign_in_at as "lastSignIn",
      p.last_active as "lastActivity", p.device, p.browser, coalesce(p.sessions,'[]') as sessions,
      exists(select 1 from private.eva_presence_days d where (d.company_id,d.user_id,d.day)=(c,m.user_id,(now() at time zone 'America/New_York')::date)) as "connectedToday"
    from public.company_members m join public.company_roles r on (r.company_id,r.id)=(m.company_id,m.role_id)
    join auth.users u on u.id=m.user_id
    left join lateral (
      select max(s.last_active) last_active,
        (array_agg(s.device order by s.last_seen desc,s.tab_id))[1] device,
        (array_agg(s.browser order by s.last_seen desc,s.tab_id))[1] browser,
        jsonb_agg(jsonb_build_object('lastSeen',s.last_seen,'lastActive',s.last_active))
          filter(where s.last_seen>now()-interval '5 minutes') sessions
      from private.eva_presence_sessions s where (s.company_id,s.user_id)=(c,m.user_id)
    ) p on true
    where m.company_id=c and m.active
  ) row);
end $$;
revoke all on function public.eva_presence_touch(uuid,uuid,boolean,text,text,boolean),public.eva_presence_directory(uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.eva_presence_touch(uuid,uuid,boolean,text,text,boolean),public.eva_presence_directory(uuid) to authenticated;

select cron.schedule('eva-presence-retention','47 8 * * *',$job$
  delete from private.eva_presence_sessions where last_seen < now()-interval '7 days';
  delete from private.eva_presence_days where day < (now() at time zone 'America/New_York')::date-13;
$job$);

notify pgrst,'reload schema';
commit;
