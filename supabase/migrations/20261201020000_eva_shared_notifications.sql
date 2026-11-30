begin;

alter table public.customer_followups add column shared_notification boolean not null default false;

create table public.customer_notifications (
  followup_id uuid not null references public.customer_followups(id) on delete cascade,
  company_id uuid not null,
  recipient_id uuid not null,
  due_at timestamptz,
  completed_at timestamptz,
  primary key (followup_id, recipient_id),
  foreign key (company_id, recipient_id) references public.company_members(company_id, user_id)
);
create index customer_notifications_inbox on public.customer_notifications(company_id, recipient_id, completed_at);
alter table public.customer_notifications enable row level security;
revoke all on public.customer_notifications from public, anon, authenticated;

create function public.share_customer_notification(target_company uuid, target_customer text,
  note_body text, reminder_due timestamptz, file_path text, file_name text)
returns integer language plpgsql security definer set search_path = '' as $$
declare saved uuid; delivered integer;
begin
  if reminder_due <= now() then raise exception 'Elige una fecha futura.'; end if;
  saved := public.save_customer_followup(target_company, target_customer, note_body, null, null, file_path, file_name);
  update public.customer_followups set shared_notification = true where id = saved;
  insert into public.customer_notifications(followup_id, company_id, recipient_id, due_at)
  select saved, target_company, m.user_id, reminder_due
  from public.company_members m
  join public.company_roles r on r.company_id = m.company_id and r.id = m.role_id
  join public.customers c on c.company_id = m.company_id and c.internal_id = target_customer
  where m.company_id = target_company and m.active and m.user_id <> auth.uid()
    and r.access_level = 'employee'
    and case private.role_assignment(r.name)
      when 'sales' then c.sales_rep_key = private.location_key(m.sales_rep)
      when 'driver' then false
      else c.location_key = private.location_key(m.customer_location)
    end;
  get diagnostics delivered = row_count;
  if delivered = 0 then raise exception 'Este cliente no tiene otros empleados asignados para recibir el aviso.'; end if;
  return delivered;
end
$$;

create function public.customer_notifications_inbox(target_company uuid, show_completed boolean)
returns table(id uuid, customer_name text, body text, due_at timestamptz, completed_at timestamptz,
  created_at timestamptz, attachment_path text, attachment_name text)
language sql stable security definer set search_path = '' as $$
  select f.id, coalesce(c.fields->>'Company Name', c.fields->>'Name', c.internal_id), f.body,
    n.due_at, n.completed_at, f.created_at, f.attachment_path, f.attachment_name
  from public.customer_notifications n
  join public.customer_followups f on f.id = n.followup_id
  join public.customers c on c.company_id = f.company_id and c.internal_id = f.internal_id
  where n.company_id = target_company and n.recipient_id = auth.uid()
    and private.can_read_customer(c.company_id, c.location_key, c.sales_rep_key)
    and (n.completed_at is not null) = show_completed
  order by coalesce(n.due_at, f.created_at), f.id
  limit 100
$$;

create function public.complete_customer_notification(target_company uuid, target_notification uuid)
returns boolean language sql security definer set search_path = '' as $$
  with changed as (
    update public.customer_notifications n set completed_at = now()
    where n.company_id = target_company and n.followup_id = target_notification
      and n.recipient_id = auth.uid() and n.completed_at is null
      and exists (
        select 1 from public.customer_followups f
        join public.customers c on c.company_id = f.company_id and c.internal_id = f.internal_id
        where f.id = n.followup_id and private.can_read_customer(c.company_id, c.location_key, c.sales_rep_key)
      )
    returning n.followup_id
  ) select exists(select 1 from changed)
$$;
revoke all on function public.share_customer_notification(uuid,text,text,timestamptz,text,text),
  public.customer_notifications_inbox(uuid,boolean), public.complete_customer_notification(uuid,uuid)
  from public, anon, authenticated;
grant execute on function public.share_customer_notification(uuid,text,text,timestamptz,text,text),
  public.customer_notifications_inbox(uuid,boolean), public.complete_customer_notification(uuid,uuid)
  to authenticated;
create function private.can_read_shared_followup(target_followup uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.customer_followups f
    where f.id = target_followup and private.company_access(f.company_id) is not null
      and (f.author_id = auth.uid() or private.company_access(f.company_id) in ('owner','admin')
        or (exists (select 1 from public.customer_notifications n where n.followup_id = f.id and n.recipient_id = auth.uid())
          and exists (
            select 1 from public.customers c where c.company_id = f.company_id and c.internal_id = f.internal_id
              and private.can_read_customer(c.company_id, c.location_key, c.sales_rep_key)
          )))
  )
$$;
revoke all on function private.can_read_shared_followup(uuid) from public, anon, authenticated;
grant execute on function private.can_read_shared_followup(uuid) to authenticated;

alter policy followups_read on public.customer_followups using (
  private.company_access(company_id) is not null and
  (not shared_notification or private.can_read_shared_followup(id))
);
create or replace function private.read_followup_attachment(path text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.customer_followups f
    where f.attachment_path = path and private.company_access(f.company_id) is not null
      and (not f.shared_notification or private.can_read_shared_followup(f.id))
  )
$$;

create function public.can_export_route_to_google(target_company uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.can_manage_route_catalog(target_company)
$$;
revoke all on function public.can_export_route_to_google(uuid) from public, anon, authenticated;
grant execute on function public.can_export_route_to_google(uuid) to authenticated;
commit;
