begin;

create table if not exists public.billing_route_folders (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  created_by uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  sheets jsonb not null default '[]'::jsonb check (jsonb_typeof(sheets) = 'array'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, id)
);

create index if not exists billing_route_folders_company_updated
  on public.billing_route_folders (company_id, updated_at desc);

alter table public.billing_route_folders enable row level security;
revoke all on public.billing_route_folders from public, anon;
grant select, insert, update, delete on public.billing_route_folders to authenticated;

create policy billing_route_folders_read on public.billing_route_folders
  for select to authenticated using (
    exists (select 1 from public.company_members m
      where m.company_id = billing_route_folders.company_id
        and m.user_id = auth.uid() and m.active)
  );
create policy billing_route_folders_insert on public.billing_route_folders
  for insert to authenticated with check (
    created_by = auth.uid() and exists (select 1 from public.company_members m
      where m.company_id = billing_route_folders.company_id
        and m.user_id = auth.uid() and m.active)
  );
create policy billing_route_folders_update on public.billing_route_folders
  for update to authenticated using (
    exists (select 1 from public.company_members m
      where m.company_id = billing_route_folders.company_id
        and m.user_id = auth.uid() and m.active)
  ) with check (
    exists (select 1 from public.company_members m
      where m.company_id = billing_route_folders.company_id
        and m.user_id = auth.uid() and m.active)
  );
create policy billing_route_folders_delete on public.billing_route_folders
  for delete to authenticated using (
    exists (select 1 from public.company_members m
      where m.company_id = billing_route_folders.company_id
        and m.user_id = auth.uid() and m.active)
  );

commit;
