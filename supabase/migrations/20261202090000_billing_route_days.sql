begin;

alter table public.billing_route_folders
  add column if not exists route_date date;

create unique index if not exists billing_route_folders_one_per_day
  on public.billing_route_folders (company_id, route_date);

commit;
