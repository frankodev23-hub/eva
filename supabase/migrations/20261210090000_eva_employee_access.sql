begin;
set local lock_timeout = '2s';

create table private.eva_employee_access_rollback (
  signature text primary key,
  definition text not null
);
revoke all on private.eva_employee_access_rollback from public, anon, authenticated;

insert into private.eva_employee_access_rollback
select signature, pg_get_functiondef(to_regprocedure(signature))
from unnest(array[
  'private.billing_access(uuid)', 'private.can_manage_route_catalog(uuid)',
  'private.receivables_snapshot_scope(uuid)', 'private.field_workspace(uuid)', 'private.can_read_customer(uuid,text,text)',
  'public.can_follow_customer(uuid,text)',
  'private.valid_followup_upload(text)', 'public.save_customer_followup(uuid,text,text,timestamptz,uuid,text,text)',
  'public.share_customer_notification(uuid,text,text,timestamptz,text,text)',
  'public.accept_company_invitation(uuid)'
]) signature;

create function private.eva_employee_permissions(target_company uuid, target_user uuid)
returns table(access_level text, workspace text, locations text[], sales_rep_key text, billing boolean, collections boolean)
language sql stable security definer set search_path = '' as $$
  select base.access_level,
    case
      when base.access_level in ('owner','admin') then 'management'
      when private.role_assignment(base.name) = 'driver' then 'driver'
      when assigned.sales_management then 'management'
      when assigned.sales then 'seller'
      else 'other'
    end,
    array(select distinct private.location_key(location)
      from unnest(array_prepend(m.customer_location, coalesce(m.additional_locations, '{}'))) location
      where private.location_key(location) is not null),
    private.location_key(m.sales_rep),
    base.access_level in ('owner','admin') or 'billing' = any(coalesce(m.operational_roles, '{}'))
      or assigned.billing or private.followup_name_key(d.name) in ('facturacion','billing'),
    base.access_level in ('owner','admin') or 'collections' = any(coalesce(m.operational_roles, '{}'))
      or assigned.collections
  from public.company_members m
  join public.company_roles base on (base.company_id,base.id) = (m.company_id,m.role_id)
  left join public.departments d on (d.company_id,d.id) = (m.company_id,m.department_id)
  cross join lateral (
    select bool_or(private.role_assignment(r.name) = 'sales_management') sales_management,
      bool_or(private.role_assignment(r.name) = 'sales') sales,
      bool_or(private.followup_name_key(r.name) in ('facturacion','billing')) billing,
      bool_or(private.followup_name_key(r.name) = 'cuentas por cobrar') collections
    from public.company_roles r
    where r.company_id = m.company_id and (r.id = m.role_id or r.id = any(m.additional_role_ids))
  ) assigned
  where m.company_id = target_company and m.user_id = target_user and m.active
$$;

create function private.eva_employee_customer_keys(target_company uuid, target_user uuid, location_key text, sales_rep_key text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select from private.eva_employee_permissions(target_company,target_user) p
    where case p.workspace
      when 'management' then true
      when 'seller' then p.sales_rep_key = eva_employee_customer_keys.sales_rep_key
      when 'driver' then false
      else location_key = any(p.locations)
    end
  )
$$;

create function private.eva_employee_customer_access(target_company uuid, target_customer text, target_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select from public.customers c
    where (c.company_id,c.internal_id) = (target_company,target_customer)
      and private.eva_employee_customer_keys(target_company,target_user,c.location_key,c.sales_rep_key)
  )
$$;

create or replace function private.field_workspace(target_company uuid)
returns text language sql stable security definer set search_path = '' as $$
  select p.workspace from private.eva_employee_permissions(target_company,auth.uid()) p
$$;

create or replace function private.can_read_customer(target_company uuid, customer_location_key text, customer_sales_rep_key text)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.eva_employee_customer_keys(target_company,auth.uid(),customer_location_key,customer_sales_rep_key)
$$;

create or replace function private.billing_access(target_company uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select p.billing from private.eva_employee_permissions(target_company,auth.uid()) p),false)
$$;

create or replace function private.can_manage_route_catalog(target_company uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.billing_access(target_company)
$$;

create or replace function private.receivables_snapshot_scope(target_company uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case when p.access_level in ('owner','admin') then 'business'
    else jsonb_build_array(m.customer_location,m.additional_locations)::text end
  from private.eva_employee_permissions(target_company,auth.uid()) p
  join public.company_members m on (m.company_id,m.user_id) = (target_company,auth.uid())
  join public.companies c on c.id = m.company_id
  where p.collections and c.netsuite_account = '5616726'
$$;

create or replace function public.can_follow_customer(target_company uuid, target_customer text)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.eva_employee_customer_access(target_company,target_customer,auth.uid())
$$;

create or replace function private.valid_followup_upload(path text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select from public.customers c
    where c.company_id::text = split_part(path,'/',1)
      and c.internal_id = split_part(path,'/',2)
      and split_part(path,'/',3) = auth.uid()::text
      and split_part(path,'/',4) ~ '^[0-9a-f-]{36}$'
      and length(path)-length(replace(path,'/','')) = 3
      and private.eva_employee_customer_access(c.company_id,c.internal_id,auth.uid())
  )
$$;

create or replace function public.save_customer_followup(target_company uuid, target_customer text,
  note_body text, activity_due timestamptz, activity_assignee uuid, file_path text, file_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare saved uuid;
begin
  if not public.can_follow_customer(target_company,target_customer) then
    raise exception 'No tienes acceso a este cliente.' using errcode = '42501';
  end if;
  if activity_due is not null and not private.eva_employee_customer_access(target_company,target_customer,activity_assignee) then
    raise exception 'Selecciona un empleado autorizado para este cliente.' using errcode = '42501';
  end if;
  if file_path is not null and (
    split_part(file_path,'/',1) <> target_company::text
    or split_part(file_path,'/',2) <> target_customer
    or not private.valid_followup_upload(file_path)
    or not exists (select from storage.objects where bucket_id = 'eva-followups' and name = file_path)
  ) then
    raise exception 'El archivo no pertenece a este seguimiento.';
  end if;
  insert into public.customer_followups
    (company_id,internal_id,body,kind,due_at,assignee_id,attachment_path,attachment_name)
  values (target_company,target_customer,coalesce(note_body,''),
    case when activity_due is null then 'note' else 'activity' end,
    activity_due,activity_assignee,file_path,file_name)
  returning id into saved;
  return saved;
end $$;

create table private.eva_notification_requests (
  company_id uuid not null,
  sender_id uuid not null,
  request_id uuid not null,
  payload jsonb not null,
  delivered integer,
  primary key (company_id,sender_id,request_id)
);
revoke all on private.eva_notification_requests from public, anon, authenticated;

create function public.share_customer_notification_once(target_company uuid, target_customer text,
  note_body text, reminder_due timestamptz, file_path text, file_name text, request_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  recipient_count integer;
  saved uuid;
  sender uuid := auth.uid();
  request_payload jsonb := jsonb_build_array(target_customer,note_body,reminder_due,file_path,file_name);
  previous private.eva_notification_requests%rowtype;
begin
  if request_id is null or not public.can_follow_customer(target_company,target_customer) then
    raise exception 'No tienes acceso a este cliente.' using errcode = '42501';
  end if;
  insert into private.eva_notification_requests(company_id,sender_id,request_id,payload)
    values (target_company,sender,request_id,request_payload) on conflict do nothing;
  if not found then
    select * into strict previous from private.eva_notification_requests r
    where (r.company_id,r.sender_id,r.request_id) = (target_company,sender,share_customer_notification_once.request_id);
    if previous.payload is distinct from request_payload then
      raise exception 'El identificador del aviso corresponde a otra solicitud.' using errcode = '22023';
    end if;
    return previous.delivered;
  end if;
  if reminder_due <= now() then raise exception 'Elige una fecha futura.'; end if;
  saved := public.save_customer_followup(target_company,target_customer,note_body,null,null,file_path,file_name);
  update public.customer_followups set shared_notification = true where id = saved;
  insert into public.customer_notifications(followup_id,company_id,recipient_id,due_at)
  select saved,target_company,m.user_id,reminder_due
  from public.company_members m
  join public.company_roles r on (r.company_id,r.id) = (m.company_id,m.role_id)
  where m.company_id = target_company and m.active and m.user_id <> sender and r.access_level = 'employee'
    and private.eva_employee_customer_access(target_company,target_customer,m.user_id);
  get diagnostics recipient_count = row_count;
  if recipient_count = 0 then raise exception 'Este cliente no tiene otros empleados autorizados para recibir el aviso.'; end if;
  update private.eva_notification_requests r set delivered = recipient_count
  where (r.company_id,r.sender_id,r.request_id) = (target_company,sender,share_customer_notification_once.request_id);
  return recipient_count;
end $$;

create or replace function public.share_customer_notification(target_company uuid, target_customer text,
  note_body text, reminder_due timestamptz, file_path text, file_name text)
returns integer language sql security definer set search_path = '' as $$
  select public.share_customer_notification_once(target_company,target_customer,note_body,reminder_due,
    file_path,file_name,gen_random_uuid())
$$;

create function private.eva_claim_event(target_company uuid, event_id uuid, event_payload jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  sender uuid := auth.uid();
  digest jsonb := to_jsonb(encode(sha256(convert_to(event_payload::text,'UTF8')),'hex'));
  previous private.eva_notification_requests%rowtype;
begin
  if event_id is null or not exists (select from private.eva_employee_permissions(target_company,sender)) then
    raise exception 'Sin acceso activo a esta empresa.' using errcode = '42501';
  end if;
  insert into private.eva_notification_requests(company_id,sender_id,request_id,payload)
  values (target_company,sender,event_id,digest) on conflict do nothing;
  if found then return null; end if;
  select * into strict previous from private.eva_notification_requests r
  where (r.company_id,r.sender_id,r.request_id) = (target_company,sender,event_id);
  if previous.payload is distinct from digest then
    raise exception 'El identificador corresponde a otra operación.' using errcode = '22023';
  end if;
  return previous.delivered;
end $$;

create function private.eva_finish_event(target_company uuid, event_id uuid, result integer)
returns integer language sql security definer set search_path = '' as $$
  update private.eva_notification_requests r set delivered = result
  where (r.company_id,r.sender_id,r.request_id) = (target_company,auth.uid(),event_id)
  returning delivered
$$;

create function public.eva_save_sales_visit_once(target_company uuid, target_customer text, target_date date,
  visit_outcome text, payment_method text, payment_amount numeric, visit_notes text, followup boolean,
  team_notes jsonb, reminder_at timestamptz, request_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  result integer;
begin
  result := private.eva_claim_event(target_company,request_id,jsonb_build_array('visit',target_customer,target_date,
    visit_outcome,payment_method,payment_amount,visit_notes,followup,team_notes,reminder_at));
  if result is not null then return result; end if;
  result := public.save_sales_visit_result(target_company,target_customer,target_date,visit_outcome,
    payment_method,payment_amount,visit_notes,followup,team_notes,reminder_at);
  return private.eva_finish_event(target_company,request_id,result);
end $$;

create function public.eva_record_driver_delivery_once(target_company uuid,target_day date,target_sheet text,target_row text,
  outcome text,payment text,amount numeric,notes text,notify_seller boolean,notify_collections boolean,
  attachment text,attachment_type text,attachment_name text,request_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  result integer;
begin
  result := private.eva_claim_event(target_company,request_id,jsonb_build_array('delivery',target_day,target_sheet,
    target_row,outcome,payment,amount,notes,notify_seller,notify_collections,attachment,attachment_type,attachment_name));
  if result is not null then return result; end if;
  result := public.record_driver_delivery(target_company,target_day,target_sheet,target_row,outcome,payment,amount,notes,
    notify_seller,notify_collections,attachment,attachment_type,attachment_name);
  return private.eva_finish_event(target_company,request_id,result);
end $$;

revoke all on function private.eva_claim_event(uuid,uuid,jsonb), private.eva_finish_event(uuid,uuid,integer),
  public.eva_save_sales_visit_once(uuid,text,date,text,text,numeric,text,boolean,jsonb,timestamptz,uuid),
  public.eva_record_driver_delivery_once(uuid,date,text,text,text,text,numeric,text,boolean,boolean,text,text,text,uuid)
  from public,anon,authenticated;
grant execute on function public.eva_save_sales_visit_once(uuid,text,date,text,text,numeric,text,boolean,jsonb,timestamptz,uuid),
  public.eva_record_driver_delivery_once(uuid,date,text,text,text,text,numeric,text,boolean,boolean,text,text,text,uuid)
  to authenticated;

create function private.eva_notification_visible(target_company uuid, target_followup uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select from public.customer_followups f
    where (f.company_id,f.id) = (target_company,target_followup)
      and private.eva_employee_customer_access(target_company,f.internal_id,auth.uid())
  )
$$;

revoke all on function private.eva_employee_permissions(uuid,uuid),
  private.eva_employee_customer_access(uuid,text,uuid), private.eva_employee_customer_keys(uuid,uuid,text,text),
  private.eva_notification_visible(uuid,uuid),
  public.share_customer_notification_once(uuid,text,text,timestamptz,text,text,uuid) from public,anon,authenticated;
grant execute on function private.eva_notification_visible(uuid,uuid),
  public.share_customer_notification_once(uuid,text,text,timestamptz,text,text,uuid) to authenticated;
grant select on public.customer_notifications to authenticated;
create policy eva_notification_recipient on public.customer_notifications for select to authenticated
  using (recipient_id = (select auth.uid()) and private.eva_notification_visible(company_id,followup_id));

alter table public.customer_notifications add column if not exists read_at timestamptz;

create function public.eva_mark_notification_read(target_company uuid, target_notification uuid)
returns boolean language sql security definer set search_path = '' as $$
  with updated as (
    update public.customer_notifications n set read_at = clock_timestamp()
    where (n.company_id,n.followup_id,n.recipient_id) = (target_company,target_notification,auth.uid())
      and n.read_at is null and private.eva_notification_visible(n.company_id,n.followup_id)
    returning n.followup_id
  )
  select exists(select from updated)
$$;
revoke all on function public.eva_mark_notification_read(uuid,uuid) from public,anon,authenticated;
grant execute on function public.eva_mark_notification_read(uuid,uuid) to authenticated;

do $realtime$
begin
  if exists (select from pg_publication where pubname = 'supabase_realtime' and not puballtables)
    and not exists (select from pg_publication_tables where pubname = 'supabase_realtime'
      and schemaname = 'public' and tablename = 'customer_notifications') then
    alter publication supabase_realtime add table public.customer_notifications;
    insert into private.eva_employee_access_rollback values
      ('@realtime','alter publication supabase_realtime drop table public.customer_notifications');
  end if;
end
$realtime$;

create function public.eva_validate_route_export(target_company uuid, requested_rows jsonb)
returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.billing_access(target_company) or jsonb_typeof(requested_rows) is distinct from 'array' then
    return false;
  end if;
  if jsonb_array_length(requested_rows) not between 1 and 2000 then return false; end if;
  return (
    with requested as (
      select row.invoice_id, row.kind, row.customer, row.document, row.amount_cents,
        case when row.kind = 'CREDIT' then 'credit' else 'invoice' end source_kind
      from jsonb_to_recordset(requested_rows) as row(invoice_id text, kind text, customer text, document text, amount_cents bigint)
    )
    select count(*) = jsonb_array_length(requested_rows)
      and count(distinct (r.source_kind,r.invoice_id)) = jsonb_array_length(requested_rows)
    from requested r
    join public.eva_transaction_archive a on (a.company_id,a.kind,a.record_id) = (target_company,r.source_kind,r.invoice_id)
    cross join private.eva_employee_permissions(target_company,auth.uid()) p
    left join public.customers c on (c.company_id,c.internal_id) = (a.company_id,a.document->>'customerId')
    where r.kind in ('INVOICE','CREDIT','COBRO')
      and r.customer = a.document->>'customer'
      and r.document = regexp_replace(btrim(a.document->>'number'),'^(INV|CM)[[:space:]]*#?[[:space:]]*(?=[0-9])','','i')
      and r.amount_cents = case when a.document->>'balance' ~ '^-?[0-9]{1,12}$'
        then (case when a.kind = 'credit' then -1 else 1 end) * abs((a.document->>'balance')::bigint) end
      and lower(btrim(a.document->>'status')) = 'open'
      and not eva_sync.document_excluded(target_company,a.kind,a.record_id)
      and private.eva_archive_document_access(target_company,a.document,a.kind)
      and (p.access_level in ('owner','admin') or
        coalesce(c.location_key,private.location_key(a.document->>'location')) = any(p.locations))
  );
end $$;
revoke all on function public.eva_validate_route_export(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.eva_validate_route_export(uuid,jsonb) to authenticated;

create or replace function public.accept_company_invitation(target_company uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  account_email text := private.verified_email();
  invitation public.company_invitations%rowtype;
begin
  if account_email is null then raise exception 'Verifica el correo al que se dirigió la invitación.'; end if;
  if not exists (select from auth.users where id = auth.uid() and nullif(encrypted_password,'') is not null for update) then
    raise exception 'Establece primero la contraseña de tu cuenta.';
  end if;
  perform 1 from public.companies where id = target_company for update;
  select i.* into invitation from public.company_invitations i
  where i.company_id = target_company and i.email = account_email and i.expires_at > now()
  for update;
  if not found then
    if exists (select from public.company_members m where (m.company_id,m.user_id) = (target_company,auth.uid()) and m.active) then
      return;
    end if;
    raise exception 'La invitación ya no está disponible.';
  end if;
  insert into public.company_members(company_id,user_id,email,role_id,department_id,customer_location,sales_rep)
  select invitation.company_id,auth.uid(),account_email,invitation.role_id,invitation.department_id,
    case when private.role_assignment(r.name) <> 'driver' then invitation.customer_location end,invitation.sales_rep
  from public.company_roles r where (r.company_id,r.id) = (invitation.company_id,invitation.role_id)
  on conflict (company_id,user_id) do nothing;
  if not found then raise exception 'Esta cuenta ya tiene una membresía. Solicita ayuda a Administración.'; end if;
  delete from public.company_invitations i where (i.company_id,i.email) = (target_company,account_email);
end $$;

notify pgrst,'reload schema';
commit;
