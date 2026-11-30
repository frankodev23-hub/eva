begin;

create table public.customer_followups (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  internal_id text not null,
  author_id uuid not null default auth.uid(),
  body text not null default '' check (char_length(body) <= 12000),
  kind text not null default 'note' check (kind in ('note', 'activity')),
  due_at timestamptz,
  assignee_id uuid,
  completed_at timestamptz,
  attachment_path text,
  attachment_name text check (char_length(attachment_name) <= 255),
  created_at timestamptz not null default now(),
  foreign key (company_id, internal_id) references public.customers (company_id, internal_id),
  foreign key (company_id, author_id) references public.company_members (company_id, user_id),
  foreign key (company_id, assignee_id) references public.company_members (company_id, user_id),
  check ((attachment_path is null) = (attachment_name is null)),
  check (btrim(body) <> '' or attachment_path is not null),
  check (kind = 'note' and due_at is null and assignee_id is null and completed_at is null
    or kind = 'activity' and due_at is not null and assignee_id is not null and btrim(body) <> '')
);
create index customer_followups_history on public.customer_followups (company_id, internal_id, created_at desc);
create index customer_followups_calendar on public.customer_followups (company_id, due_at) where kind = 'activity';

alter table public.customer_followups enable row level security;
revoke all on public.customer_followups from public, anon, authenticated;
grant select on public.customer_followups to authenticated;
create policy followups_read on public.customer_followups for select to authenticated
  using (private.company_access(company_id) is not null);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('eva-followups', 'eva-followups', false, 10485760,
  array['image/jpeg','image/png','image/webp','application/pdf','text/plain','text/csv',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']);

create function private.valid_followup_upload(path text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.customers c
    where c.company_id::text = split_part(path, '/', 1)
      and c.internal_id = split_part(path, '/', 2)
      and split_part(path, '/', 3) = auth.uid()::text
      and split_part(path, '/', 4) ~ '^[0-9a-f-]{36}$'
      and length(path) - length(replace(path, '/', '')) = 3
      and private.company_access(c.company_id) is not null
  )
$$;

create function private.read_followup_attachment(path text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.customer_followups f
    where f.attachment_path = path and private.company_access(f.company_id) is not null
  )
$$;

create policy followup_attachment_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'eva-followups' and private.valid_followup_upload(name));
create policy followup_attachment_read on storage.objects for select to authenticated
  using (bucket_id = 'eva-followups' and private.read_followup_attachment(name));

create function public.shared_customer_catalog(target_company uuid, query_text text, page_number integer)
returns table (internal_id text, fields jsonb) language sql stable security definer set search_path = '' as $$
  select c.internal_id, jsonb_strip_nulls(jsonb_build_object(
    'Name', c.fields->'Name', 'Company Name', c.fields->'Company Name',
    'CAD Territory', c.fields->'CAD Territory', 'Customer Location', c.fields->'Customer Location',
    'Phone', c.fields->'Phone', 'Terms', c.fields->'Terms', 'Sales Rep', c.fields->'Sales Rep'))
  from public.customers c
  where c.company_id = target_company and private.company_access(target_company) is not null
    and strpos(lower(concat_ws(' ', c.internal_id, c.fields->>'Name', c.fields->>'Company Name',
      c.fields->>'Billing City', c.fields->>'Customer Location', c.fields->>'CAD Territory',
      c.fields->>'Sales Rep', c.fields->>'Phone', c.fields->>'Terms')), lower(btrim(left(query_text, 120)))) > 0
  order by c.internal_id limit 26 offset (greatest(0, least(page_number, 10000)) * 25)
$$;

create function public.followup_team(target_company uuid)
returns table (user_id uuid, email text, active boolean) language sql stable security definer set search_path = '' as $$
  select m.user_id, m.email, m.active from public.company_members m
  where m.company_id = target_company and private.company_access(target_company) is not null
  order by m.email
$$;

create function public.can_follow_customer(target_company uuid, target_customer text)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.company_access(target_company) is not null and exists (
    select 1 from public.customers where company_id = target_company and internal_id = target_customer
  )
$$;

create function public.save_customer_followup(target_company uuid, target_customer text,
  note_body text, activity_due timestamptz, activity_assignee uuid, file_path text, file_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare saved uuid;
begin
  if not public.can_follow_customer(target_company, target_customer) then
    raise exception 'No tienes acceso a este cliente.';
  end if;
  if activity_due is not null and not exists (
    select 1 from public.company_members
    where company_id = target_company and user_id = activity_assignee and active
  ) then
    raise exception 'Selecciona un empleado activo de la empresa.';
  end if;
  if file_path is not null and (
    split_part(file_path, '/', 1) <> target_company::text
    or split_part(file_path, '/', 2) <> target_customer
    or not private.valid_followup_upload(file_path)
    or not exists (select 1 from storage.objects where bucket_id = 'eva-followups' and name = file_path)
  ) then
    raise exception 'El archivo no pertenece a este seguimiento.';
  end if;
  insert into public.customer_followups
    (company_id, internal_id, body, kind, due_at, assignee_id, attachment_path, attachment_name)
    values (target_company, target_customer, coalesce(note_body, ''),
      case when activity_due is null then 'note' else 'activity' end,
      activity_due, activity_assignee, file_path, file_name)
    returning id into saved;
  return saved;
end
$$;

create unique index customer_followup_attachment on public.customer_followups (attachment_path) where attachment_path is not null;

create function public.complete_customer_activity(target_company uuid, target_activity uuid)
returns boolean language sql security definer set search_path = '' as $$
  with completed as (
    update public.customer_followups f set completed_at = now()
    where f.id = target_activity and f.company_id = target_company
      and f.kind = 'activity' and f.completed_at is null
      and private.company_access(f.company_id) is not null
      and (auth.uid() in (f.assignee_id, f.author_id)
        or private.company_access(f.company_id) in ('owner', 'admin'))
    returning f.id
  ) select exists (select 1 from completed)
$$;

revoke all on function private.valid_followup_upload(text), private.read_followup_attachment(text),
  public.shared_customer_catalog(uuid, text, integer), public.followup_team(uuid),
  public.can_follow_customer(uuid, text), public.save_customer_followup(uuid, text, text, timestamptz, uuid, text, text),
  public.complete_customer_activity(uuid, uuid) from public, anon, authenticated;
grant execute on function private.valid_followup_upload(text), private.read_followup_attachment(text),
  public.shared_customer_catalog(uuid, text, integer), public.followup_team(uuid),
  public.can_follow_customer(uuid, text), public.save_customer_followup(uuid, text, text, timestamptz, uuid, text, text),
  public.complete_customer_activity(uuid, uuid) to authenticated;

commit;
