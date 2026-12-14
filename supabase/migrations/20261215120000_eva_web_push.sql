begin;
set local lock_timeout='2s';

-- Only a high-entropy token digest is stored here. The raw value lives in the sender.
create table private.eva_push_worker_config(singleton boolean primary key check(singleton), token_digest bytea not null);
create table private.eva_push_devices(
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null, endpoint text not null unique, p256dh text not null, secret text not null,
  enabled boolean not null default true, touched_at timestamptz not null default clock_timestamp()
);
create index eva_push_devices_user on private.eva_push_devices(user_id) where enabled;
create table private.eva_push_jobs(
  id uuid primary key default gen_random_uuid(), device_id uuid not null references private.eva_push_devices(id),
  recipient uuid not null, company_id uuid, event_kind text not null, source_key text not null,
  route_notice bigint, followup uuid,
  created_at timestamptz not null default clock_timestamp(), due_at timestamptz not null default clock_timestamp(),
  attempts integer not null default 0, lease uuid, leased_until timestamptz, completed_at timestamptz,
  unique(device_id,recipient,event_kind,source_key)
);
create index eva_push_jobs_due on private.eva_push_jobs(due_at) where completed_at is null and attempts<5;
revoke all on private.eva_push_worker_config,private.eva_push_devices,private.eva_push_jobs from public,anon,authenticated,service_role;

create function public.eva_push_register(target text, public_key text, auth_key text)
returns uuid language plpgsql security definer set search_path='' as $$
declare saved uuid;
begin
  if auth.uid() is null or target is null or length(target)>2048
    or target !~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)?web\.push\.apple\.com)/[^[:space:]#]+$'
    or coalesce(public_key,'') !~ '^[A-Za-z0-9_-]{87}$' or coalesce(auth_key,'') !~ '^[A-Za-z0-9_-]{22}$'
  then raise exception 'Suscripción push no válida.' using errcode='22023'; end if;
  insert into private.eva_push_devices(user_id,endpoint,p256dh,secret)
    values(auth.uid(),target,public_key,auth_key)
    on conflict(endpoint) do update set user_id=excluded.user_id,p256dh=excluded.p256dh,secret=excluded.secret,
      enabled=true,touched_at=clock_timestamp()
    where private.eva_push_devices.user_id=excluded.user_id
    returning id into saved;
  if saved is null then raise exception 'Restablece la suscripción en este dispositivo.' using errcode='42501'; end if;
  return saved;
end $$;

create function public.eva_push_status(target text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select from private.eva_push_devices d where (d.user_id,d.endpoint)=(auth.uid(),target) and d.enabled)
$$;

create function public.eva_push_unregister(target text)
returns void language sql security definer set search_path='' as $$
  update private.eva_push_devices d set enabled=false where (d.user_id,d.endpoint)=(auth.uid(),target)
$$;

create function public.eva_push_test(target text)
returns boolean language sql security definer set search_path='' as $$
  with queued as (
    insert into private.eva_push_jobs(device_id,recipient,event_kind,source_key)
    select id,user_id,'test',(extract(epoch from now())::bigint/60)::text
    from private.eva_push_devices where (user_id,endpoint)=(auth.uid(),target) and enabled
    on conflict do nothing returning id
  ) select exists(select from queued)
$$;

create function private.eva_push_queue_route()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into private.eva_push_jobs(device_id,recipient,company_id,event_kind,source_key,route_notice)
  select d.id,new.recipient,new.company_id,'route',new.id::text,new.id
  from private.eva_push_devices d where d.user_id=new.recipient and d.enabled
  on conflict do nothing;
  return new;
end $$;
create trigger eva_push_queue_route after insert on private.eva_route_notices
for each row execute function private.eva_push_queue_route();

create function private.eva_push_queue_followup()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into private.eva_push_jobs(device_id,recipient,company_id,event_kind,source_key,followup)
  select d.id,new.recipient_id,new.company_id,'followup',new.company_id::text||':'||new.followup_id,new.followup_id
  from private.eva_push_devices d where d.user_id=new.recipient_id and d.enabled
  on conflict do nothing;
  return new;
end $$;
create trigger eva_push_queue_followup after insert on public.customer_notifications
for each row execute function private.eva_push_queue_followup();

create function private.eva_push_authorized(job private.eva_push_jobs)
returns boolean language sql stable set search_path='' as $$
  select exists(select from private.eva_push_devices d
    where (d.id,d.user_id)=(job.device_id,job.recipient) and d.enabled)
    and case job.event_kind
      when 'test' then true
      when 'route' then private.eva_has_driver_role(job.company_id,job.recipient)
        and exists(select from private.eva_employee_permissions(job.company_id,job.recipient))
        and exists(select from private.eva_route_notices n
          where (n.id,n.company_id,n.recipient)=(job.route_notice,job.company_id,job.recipient)
            and n.read_at is null
            and (n.event in ('cancelled','reassigned') or exists(select from private.eva_route_dispatch a
              join public.driver_route_assignments link on (link.company_id,link.user_id,link.resource_id)=(a.company_id,a.driver_id,a.resource_id)
              join public.route_catalog resource on (resource.company_id,resource.resource_id)=(link.company_id,link.resource_id)
              cross join lateral private.eva_employee_permissions(a.company_id,a.driver_id) perms
              where (a.company_id,a.day,a.sheet_id,a.driver_id)=(n.company_id,n.day,n.sheet_id,n.recipient)
                and resource.resource_active and private.location_key(resource.territory)=any(perms.locations))))
      when 'followup' then exists(select from public.customer_notifications n
        join public.customer_followups f on (f.company_id,f.id)=(n.company_id,n.followup_id)
        where (n.company_id,n.followup_id,n.recipient_id)=(job.company_id,job.followup,job.recipient)
          and n.read_at is null and private.eva_employee_customer_access(job.company_id,f.internal_id,job.recipient))
      else false
    end
$$;

create function private.eva_push_worker_allowed(worker_token text)
returns boolean language sql stable set search_path='' as $$
  select length(worker_token) between 43 and 128 and exists(select from private.eva_push_worker_config w
    where w.token_digest=sha256(convert_to(worker_token,'UTF8')))
$$;

create function public.eva_push_claim(worker_token text)
returns table(id uuid, lease uuid, endpoint text, p256dh text, secret text, kind text, route_day date, company_id uuid)
language plpgsql security definer set search_path='' set statement_timeout='5s' as $$
begin
  if private.eva_push_worker_allowed(worker_token) is not true then raise insufficient_privilege; end if;
  return query
    with candidates as (
      select j.id,private.eva_push_authorized(j) authorized from private.eva_push_jobs j
      where j.completed_at is null and j.attempts<5 and j.due_at<=now()
        and j.created_at>now()-interval '24 hours' and (j.leased_until is null or j.leased_until<=now())
      order by j.due_at,j.id limit 12 for update skip locked
    ), leased as (
      update private.eva_push_jobs j set attempts=j.attempts+1,lease=gen_random_uuid(),
        leased_until=now()+interval '2 minutes',completed_at=case when not candidates.authorized then now() end
      from candidates where j.id=candidates.id returning j.*
    )
    select j.id,j.lease,d.endpoint,d.p256dh,d.secret,j.event_kind,n.day,j.company_id
    from leased j join private.eva_push_devices d on d.id=j.device_id
    left join private.eva_route_notices n on n.id=j.route_notice where j.completed_at is null;
end $$;

create function public.eva_push_finish(worker_token text, job_id uuid, job_lease uuid, outcome text)
returns void language plpgsql security definer set search_path='' set statement_timeout='5s' as $$
declare job private.eva_push_jobs%rowtype;
begin
  if private.eva_push_worker_allowed(worker_token) is not true then raise insufficient_privilege; end if;
  if outcome is null or outcome not in ('sent','gone','rejected','retry') then raise exception 'Resultado push inválido'; end if;
  select j.* into job from private.eva_push_jobs j where (j.id,j.lease)=(job_id,job_lease) and j.completed_at is null for update;
  if not found then return; end if;
  if outcome='gone' then
    update private.eva_push_devices d set enabled=false
      where (d.id,d.user_id)=(job.device_id,job.recipient) and d.touched_at<=job.leased_until-interval '2 minutes';
  end if;
  update private.eva_push_jobs j set lease=null,leased_until=null,
    completed_at=case when outcome<>'retry' or job.attempts>=5 then now() end,
    due_at=now()+make_interval(mins=>power(2,job.attempts)::integer)
  where j.id=job.id;
end $$;

revoke all on function private.eva_push_queue_route(),private.eva_push_queue_followup(),private.eva_push_authorized(private.eva_push_jobs),
  private.eva_push_worker_allowed(text),public.eva_push_register(text,text,text),public.eva_push_unregister(text),
  public.eva_push_status(text),public.eva_push_test(text),public.eva_push_claim(text),public.eva_push_finish(text,uuid,uuid,text)
  from public,anon,authenticated,service_role;
grant execute on function public.eva_push_register(text,text,text),public.eva_push_unregister(text),public.eva_push_status(text),public.eva_push_test(text) to authenticated;
grant execute on function public.eva_push_claim(text),public.eva_push_finish(text,uuid,uuid,text) to anon;
commit;
