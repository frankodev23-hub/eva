begin;

create function private.receivables_snapshot_scope(target_company uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case when r.access_level in ('owner','admin') then 'business'
    else jsonb_build_array(m.customer_location, m.additional_locations)::text end
  from public.company_members m join public.company_roles r on r.company_id=m.company_id and r.id=m.role_id
  join public.companies c on c.id=m.company_id
  where m.company_id=target_company and m.user_id=auth.uid() and m.active and c.netsuite_account='5616726'
    and (r.access_level in ('owner','admin') or 'collections'=any(m.operational_roles)
      or private.followup_name_key(r.name)='cuentas por cobrar')
$$;

create table public.receivables_snapshots (
  company_id uuid not null,
  user_id uuid not null default auth.uid(),
  scope text not null,
  payload jsonb not null check (jsonb_typeof(payload->'customers')='array' and octet_length(payload::text)<=8388608),
  updated_at timestamptz not null,
  primary key (company_id, user_id),
  foreign key (company_id,user_id) references public.company_members(company_id,user_id) on delete cascade
);
alter table public.receivables_snapshots enable row level security;
create policy receivables_snapshot_read on public.receivables_snapshots for select to authenticated
  using (user_id=auth.uid() and scope=private.receivables_snapshot_scope(company_id));
grant select on public.receivables_snapshots to authenticated;

create or replace function private.can_read_customer(target_company uuid, customer_location_key text, customer_sales_rep_key text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.company_members m join public.company_roles r on r.company_id=m.company_id and r.id=m.role_id
    where m.company_id=target_company and m.user_id=auth.uid() and m.active
      and (r.access_level in ('owner','admin') or case private.role_assignment(r.name)
        when 'sales' then customer_sales_rep_key=private.location_key(m.sales_rep)
        when 'driver' then false
        else customer_location_key=private.location_key(m.customer_location)
          or exists(select 1 from unnest(m.additional_locations) location where private.location_key(location)=customer_location_key)
      end)
  )
$$;

create function public.save_receivables_snapshot(target_company uuid, snapshot jsonb, fetch_started timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare current_scope text := private.receivables_snapshot_scope(target_company); latest jsonb;
begin
  if current_scope is null then raise exception 'Sin acceso a Cobranzas.'; end if;
  if fetch_started is null or fetch_started > now() + interval '5 minutes' then raise exception 'Fecha de consulta inválida.'; end if;
  if current_scope<>'business' and exists (
    select 1 from jsonb_array_elements(snapshot->'customers') item
    left join lateral public.receivables_customer_assignments(target_company,array[item->>'name']) permitted on true
    where permitted.customer_name is null
  ) then raise exception 'La asignación de locaciones cambió. Vuelve a consultar las facturas.'; end if;
  insert into public.receivables_snapshots as saved values (target_company,auth.uid(),current_scope,snapshot,fetch_started)
  on conflict (company_id,user_id) do update
    set payload=excluded.payload, scope=excluded.scope, updated_at=excluded.updated_at
    where saved.scope<>excluded.scope or saved.updated_at<=excluded.updated_at;
  select payload into latest from public.receivables_snapshots where company_id=target_company and user_id=auth.uid();
  return latest;
end
$$;

create function public.save_sales_visit_result(target_company uuid, target_customer text, target_date date,
  visit_outcome text, payment_method text, payment_amount numeric, visit_notes text, followup boolean,
  team_notes jsonb, reminder_at timestamptz)
returns integer language plpgsql security definer set search_path = '' as $$
declare note record; saved uuid; sent integer := 0; count_sent integer;
begin
  perform public.save_sales_route_visit(target_company,target_customer,target_date,visit_outcome,
    payment_method,payment_amount,visit_notes,followup);
  for note in select key, btrim(value) as body from jsonb_each_text(team_notes)
    where key in ('billing','collections','sales') and btrim(value) <> ''
  loop
    if char_length(note.body)>2000 then raise exception 'Los comentarios admiten hasta 2000 caracteres.'; end if;
    saved := public.save_customer_followup(target_company,target_customer,note.body,null,null,null,null);
    update public.customer_followups set shared_notification=true where id=saved;
    insert into public.customer_notifications(followup_id,company_id,recipient_id)
    select saved,target_company,m.user_id
    from public.company_members m
    join public.company_roles r on r.company_id=m.company_id and r.id=m.role_id
    join public.customers c on c.company_id=m.company_id and c.internal_id=target_customer
    where m.company_id=target_company and m.active and m.user_id<>auth.uid() and (
      r.access_level in ('admin','owner') or
      (case note.key
        when 'sales' then private.role_assignment(r.name)='sales' and c.sales_rep_key=private.location_key(m.sales_rep)
        else (note.key=any(m.operational_roles) or private.followup_name_key(r.name)=
          case note.key when 'billing' then 'facturacion' else 'cuentas por cobrar' end)
          and c.fields->>'Customer Location'=any(array_append(m.additional_locations,m.customer_location))
      end));
    get diagnostics count_sent=row_count;
    if count_sent=0 then raise exception 'No hay destinatarios activos para este comentario.'; end if;
    sent:=sent+count_sent;
  end loop;
  if reminder_at is not null then
    if reminder_at<=now() then raise exception 'Elige una fecha futura para el recordatorio.'; end if;
    perform public.save_customer_followup(target_company,target_customer,
      coalesce(nullif(btrim(visit_notes),''),'Seguimiento de visita'),reminder_at,auth.uid(),null,null);
  end if;
  return sent;
end
$$;

revoke all on function private.receivables_snapshot_scope(uuid),
  public.save_receivables_snapshot(uuid,jsonb,timestamptz),
  public.save_sales_visit_result(uuid,text,date,text,text,numeric,text,boolean,jsonb,timestamptz) from public,anon,authenticated;
grant execute on function private.receivables_snapshot_scope(uuid),
  public.save_receivables_snapshot(uuid,jsonb,timestamptz),
  public.save_sales_visit_result(uuid,text,date,text,text,numeric,text,boolean,jsonb,timestamptz) to authenticated;
create table public.driver_route_assignments (
  company_id uuid not null,
  user_id uuid not null,
  route_label text not null check(char_length(btrim(route_label)) between 1 and 120),
  primary key(company_id,user_id),
  unique(company_id,route_label),
  foreign key(company_id,user_id) references public.company_members(company_id,user_id) on delete cascade
);
alter table public.driver_route_assignments enable row level security;
grant select,insert,update,delete on public.driver_route_assignments to authenticated;
create policy driver_assignment_admin on public.driver_route_assignments for all to authenticated
  using(private.is_location_admin(company_id)) with check(private.is_location_admin(company_id));

create table public.driver_delivery_results (
  company_id uuid not null,
  driver_id uuid not null,
  delivery_day date not null,
  sheet_id text not null,
  row_key text not null,
  customer text not null,
  invoice text not null,
  route text,
  outcome text not null check(outcome in ('delivered','partial','failed')),
  payment text not null check(payment in ('pending','unpaid','cash','check','transfer','other')),
  amount numeric(12,2),
  notes text not null check(char_length(notes)<=2000),
  returned boolean not null,
  complaint boolean not null,
  updated_at timestamptz not null default now(),
  primary key(company_id,driver_id,delivery_day,sheet_id,row_key),
  foreign key(company_id,driver_id) references public.company_members(company_id,user_id),
  check ((payment in ('pending','unpaid') and amount is null) or
    (payment not in ('pending','unpaid') and amount is not null and amount>0))
);
alter table public.driver_delivery_results enable row level security;

create function public.driver_delivery_stops(target_company uuid, target_day date)
returns table (sheet_id text, row_key text, route text, customer text, invoice text,
  outcome text, payment text, amount numeric, notes text, returned boolean, complaint boolean)
language sql stable security definer set search_path='' as $$
  select sheet->>'id', stop->>'key', sheet#>>'{header,route}', stop->>'customer', stop->>'document',
    result.outcome,result.payment,result.amount,result.notes,result.returned,result.complaint
  from public.driver_route_assignments a
  join public.company_members m on m.company_id=a.company_id and m.user_id=a.user_id and m.active
  join public.company_roles r on r.company_id=m.company_id and r.id=m.role_id and private.role_assignment(r.name)='driver'
  join public.billing_route_folders f on f.company_id=a.company_id and f.route_date=target_day
  cross join lateral jsonb_array_elements(f.sheets) sheet
  cross join lateral jsonb_array_elements(sheet->'rows') stop
  left join public.driver_delivery_results result on result.company_id=f.company_id and result.driver_id=a.user_id
    and result.delivery_day=f.route_date and result.sheet_id=sheet->>'id' and result.row_key=stop->>'key'
  where a.company_id=target_company and a.user_id=auth.uid()
    and sheet#>>'{header,driver}'=a.route_label and stop->>'kind'='INVOICE'
    and nullif(stop->>'key','') is not null and nullif(sheet->>'id','') is not null
$$;

create function public.save_driver_delivery(target_company uuid, target_day date, target_sheet text, target_row text,
  outcome text, payment text, amount numeric, notes text, returned boolean, complaint boolean)
returns void language plpgsql security definer set search_path='' as $$
declare stop record;
begin
  select s.customer,s.invoice,s.route into stop from public.driver_delivery_stops(target_company,target_day) s
    where s.sheet_id=target_sheet and s.row_key=target_row;
  if not found then raise exception 'La entrega no está en tu hoja de ruta.'; end if;
  insert into public.driver_delivery_results as existing
    (company_id,driver_id,delivery_day,sheet_id,row_key,customer,invoice,route,outcome,payment,amount,notes,returned,complaint)
  values(target_company,auth.uid(),target_day,target_sheet,target_row,stop.customer,stop.invoice,stop.route,outcome,payment,amount,notes,returned,complaint)
  on conflict(company_id,driver_id,delivery_day,sheet_id,row_key) do update
    set customer=excluded.customer,invoice=excluded.invoice,route=excluded.route,outcome=excluded.outcome,payment=excluded.payment,amount=excluded.amount,notes=excluded.notes,
      returned=excluded.returned,complaint=excluded.complaint,updated_at=now();
end
$$;

create function public.receivables_delivery_results(target_company uuid, target_day date)
returns table (driver_id uuid, sheet_id text, row_key text, customer text, invoice text, route text,
  outcome text, payment text, amount numeric, notes text, returned boolean, complaint boolean)
language sql stable security definer set search_path='' as $$
  with viewer as (select private.receivables_snapshot_scope(target_company) as scope)
  select d.driver_id,d.sheet_id,d.row_key,d.customer,d.invoice,d.route,d.outcome,d.payment,d.amount,d.notes,d.returned,d.complaint
  from public.driver_delivery_results d cross join viewer
  where d.company_id=target_company and d.delivery_day=target_day and viewer.scope is not null
    and (viewer.scope='business' or exists(
      select 1 from public.receivables_customer_assignments(target_company,array[d.customer])))
  order by d.customer,d.invoice,d.driver_id,d.sheet_id,d.row_key
$$;

revoke all on function public.driver_delivery_stops(uuid,date), public.receivables_delivery_results(uuid,date),
  public.save_driver_delivery(uuid,date,text,text,text,text,numeric,text,boolean,boolean) from public,anon,authenticated;
grant execute on function public.driver_delivery_stops(uuid,date), public.receivables_delivery_results(uuid,date),
  public.save_driver_delivery(uuid,date,text,text,text,text,numeric,text,boolean,boolean) to authenticated;
commit;
