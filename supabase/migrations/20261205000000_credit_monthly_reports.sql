begin;

create or replace function private.can_manage_credit_products(target_company uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.company_members m join public.company_roles r on r.company_id=m.company_id
    and (r.id=m.role_id or r.id=any(m.additional_role_ids))
    where m.company_id=target_company and m.user_id=auth.uid() and m.active
      and (r.access_level in ('owner','admin') or 'credits_returns'=any(m.operational_roles)
        or private.followup_name_key(r.name) in ('creditos y retornos','credits and returns')))
$$;

create or replace function public.credit_customer_choices(target_company uuid, term text)
returns table(internal_id text, fields jsonb) language sql stable security definer set search_path = '' as $$
  select c.internal_id, jsonb_build_object('Name', c.fields->'Name', 'Company Name', c.fields->'Company Name',
    'Customer Location', c.fields->'Customer Location', 'Sales Rep', c.fields->'Sales Rep')
  from public.customers c
  where c.company_id = target_company and char_length(btrim(term)) between 2 and 100 and private.followup_name_key(term) <> ''
    and private.can_manage_credit_products(target_company)
    and (strpos(private.followup_name_key(c.fields->>'Name'), private.followup_name_key(term)) > 0
      or strpos(private.followup_name_key(c.fields->>'Company Name'), private.followup_name_key(term)) > 0
      or c.internal_id = btrim(term))
  order by c.fields->>'Name', c.internal_id
  limit 30
$$;

create table public.credit_midway_products (
  company_id uuid not null references public.companies(id) on delete cascade,
  upc text not null, code text not null, description text not null, price numeric, category text not null check(category in ('GNA','Mix')),
  primary key(company_id,upc)
);
create table public.credit_report_seed (
  company_id uuid not null references public.companies(id) on delete cascade,
  report_month date not null,
  row_key text not null,
  category text not null check(category in ('PH','Dates','GNA','Mix')),
  cells jsonb not null check(jsonb_typeof(cells)='array'),
  primary key(company_id,report_month,row_key)
);
create table public.credit_report_edits (
  company_id uuid not null references public.companies(id) on delete cascade,
  report_month date not null,
  row_key text not null,
  expiry text not null check(length(expiry)<=30),
  lot text not null check(length(lot)<=100),
  primary key(company_id,report_month,row_key)
);
alter table public.credit_midway_products enable row level security;
alter table public.credit_report_seed enable row level security;
alter table public.credit_report_edits enable row level security;
grant select on public.credit_midway_products to authenticated;
create policy credit_midway_catalog_read on public.credit_midway_products for select to authenticated using(private.can_manage_credit_products(company_id));

create function private.credit_report_rows(target_company uuid,target_month date)
returns table(row_key text,category text,cells jsonb)
language sql stable security definer set search_path='' as $$
  select s.row_key,s.category,s.cells from public.credit_report_seed s
    where s.company_id=target_company and s.report_month=target_month
  union all
  select d.id::text||':'||(line->>'key'),line->>'category',line->'cells'
  from public.credit_drafts d
  cross join lateral jsonb_array_elements(case when jsonb_typeof(d.details->'reportLines')='array'
    then d.details->'reportLines' else '[]'::jsonb end) line
  where d.company_id=target_company and d.credit_date>=target_month and d.credit_date<target_month+interval '1 month'
    and line->>'category' in ('PH','Mix','GNA') and jsonb_typeof(line->'cells')='array' and nullif(line->>'key','') is not null
$$;
revoke all on function private.credit_report_rows(uuid,date) from public,anon,authenticated;
create index if not exists credit_drafts_report_month on public.credit_drafts(company_id,credit_date);

create function public.credit_month_report(target_company uuid,target_month date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not private.can_manage_credit_products(target_company) then raise exception 'Sin acceso a Créditos y Retornos.'; end if;
  return jsonb_build_object('credits',(select count(*) from public.credit_drafts d
    where d.company_id=target_company and d.credit_date>=target_month and d.credit_date<target_month+interval '1 month'),
    'rows',(select coalesce(jsonb_agg(jsonb_build_object('key',r.row_key,'category',r.category,'cells',
      case when e.row_key is null then r.cells when r.category='Dates' then jsonb_set(r.cells,'{1}',to_jsonb(e.expiry))
        when r.category='PH' then jsonb_set(r.cells,'{8}',to_jsonb(e.expiry))
        else jsonb_set(jsonb_set(r.cells,'{4}',to_jsonb(e.lot)),'{5}',to_jsonb(e.expiry)) end)
      order by r.category,r.row_key),'[]'::jsonb)
      from private.credit_report_rows(target_company,target_month) r
      left join public.credit_report_edits e on e.company_id=target_company and e.report_month=target_month and e.row_key=r.row_key));
end
$$;
create function public.edit_credit_month_line(target_company uuid,target_month date,target_key text,expiry text,lot text)
returns void language plpgsql security definer set search_path='' as $$
declare group_name text;
begin
  if not private.can_manage_credit_products(target_company) then raise exception 'Sin acceso a Créditos y Retornos.'; end if;
  select r.category into group_name from private.credit_report_rows(target_company,target_month) r where r.row_key=target_key;
  if not found then raise exception 'La línea del reporte ya no está disponible.'; end if;
  if length(expiry)>30 or length(lot)>100 or (nullif(btrim(expiry),'') is not null and expiry !~ '^(\d{4}-\d{2}-\d{2}|\d{1,2}/\d{2,4})$') then
    raise exception 'Usa AAAA-MM-DD o MM/AA para el vencimiento.'; end if;
  insert into public.credit_report_edits values(target_company,target_month,target_key,btrim(coalesce(expiry,'')),
    case when group_name in ('GNA','Mix') then btrim(coalesce(lot,'')) else '' end)
  on conflict(company_id,report_month,row_key) do update set expiry=excluded.expiry,lot=excluded.lot;
end
$$;
revoke all on function public.credit_month_report(uuid,date),public.edit_credit_month_line(uuid,date,text,text,text) from public,anon,authenticated;
grant execute on function public.credit_month_report(uuid,date),public.edit_credit_month_line(uuid,date,text,text,text) to authenticated;

commit;
