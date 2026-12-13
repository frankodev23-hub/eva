CREATE OR REPLACE FUNCTION private.company_access(target_company uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select r.access_level from public.company_members m
  join public.company_roles r on r.company_id = m.company_id and r.id = m.role_id
  where m.company_id = target_company and m.user_id = auth.uid() and m.active
$function$;
CREATE OR REPLACE FUNCTION private.location_key(location text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select nullif(lower(btrim(regexp_replace(location, '[[:space:]]+', ' ', 'g'))), '')
$function$;
CREATE OR REPLACE FUNCTION private.role_assignment(name text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case
    when lower(btrim(name)) in ('ventas general','sales','administrador de ventas','sales manager') then 'sales_management'
    when lower(btrim(name)) in ('vendedor', 'vendedores', 'sales rep', 'sales representative') then 'sales'
    when lower(btrim(name)) in ('conductor', 'conductores', 'driver', 'drivers') then 'driver'
    else 'location' end
$function$;
CREATE OR REPLACE FUNCTION private.field_workspace(target_company uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when r.access_level in ('owner','admin') then 'management'
    when private.role_assignment(r.name)='driver' then 'driver'
    when private.role_assignment(r.name)='sales_management' or exists(
      select 1 from public.company_roles extra where extra.company_id=m.company_id
        and extra.id=any(m.additional_role_ids) and private.role_assignment(extra.name)='sales_management') then 'management'
    when private.role_assignment(r.name)='sales' or exists(
      select 1 from public.company_roles extra where extra.company_id=m.company_id
        and extra.id=any(m.additional_role_ids) and private.role_assignment(extra.name)='sales') then 'seller'
    else 'other' end
  from public.company_members m join public.company_roles r on r.company_id=m.company_id and r.id=m.role_id
  where m.company_id=target_company and m.user_id=auth.uid() and m.active
$function$;
CREATE OR REPLACE FUNCTION private.can_read_customer(target_company uuid, customer_location_key text, customer_sales_rep_key text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.company_members m join public.company_roles r on r.company_id=m.company_id and r.id=m.role_id
    where m.company_id=target_company and m.user_id=auth.uid() and m.active
      and (private.field_workspace(target_company)='management' or case private.field_workspace(target_company)
        when 'seller' then nullif(private.location_key(m.sales_rep),'')=customer_sales_rep_key
        when 'driver' then false
        else customer_location_key=private.location_key(m.customer_location)
          or exists(select 1 from unnest(m.additional_locations) location where private.location_key(location)=customer_location_key)
      end)
  )
$function$;
CREATE OR REPLACE FUNCTION private.followup_name_key(value text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select btrim(regexp_replace(translate(lower(coalesce(value, '')),
    'áéíóúüñ', 'aeiouun'), '[^[:alnum:]]+', ' ', 'g'))
$function$;
CREATE OR REPLACE FUNCTION private.billing_access(target_company uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.company_members m join public.company_roles r
      on r.company_id = m.company_id and r.id = m.role_id
    where m.company_id = target_company and m.user_id = auth.uid() and m.active
      and (r.access_level in ('owner', 'admin')
        or private.followup_name_key(r.name) in ('facturacion', 'billing'))
  )
$function$;
CREATE OR REPLACE FUNCTION private.receivables_snapshot_scope(target_company uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when r.access_level in ('owner','admin') then 'business'
    else jsonb_build_array(m.customer_location, m.additional_locations)::text end
  from public.company_members m join public.company_roles r on r.company_id=m.company_id and r.id=m.role_id
  join public.companies c on c.id=m.company_id
  where m.company_id=target_company and m.user_id=auth.uid() and m.active and c.netsuite_account='5616726'
    and (r.access_level in ('owner','admin') or 'collections'=any(m.operational_roles)
      or private.followup_name_key(r.name)='cuentas por cobrar')
$function$;
CREATE OR REPLACE FUNCTION private.verified_email()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select lower(email) from auth.users
  where id = auth.uid() and email_confirmed_at is not null
$function$;
CREATE OR REPLACE FUNCTION public.accept_company_invitation(target_company uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare account_email text := private.verified_email();
begin
  if account_email is null then
    raise exception 'Verifica el correo al que se dirigió la invitación.';
  end if;
  perform 1 from auth.users where id = auth.uid() for update;
  perform 1 from public.companies where id = target_company for update;
  insert into public.company_members (company_id, user_id, email, role_id, department_id, customer_location, sales_rep)
    select i.company_id, auth.uid(), account_email, i.role_id, i.department_id,
      case when private.role_assignment(r.name) <> 'driver' then i.customer_location end, i.sales_rep
    from public.company_invitations i
    join public.company_roles r on r.company_id = i.company_id and r.id = i.role_id
    where i.company_id = target_company and i.email = account_email and i.expires_at > now()
  on conflict (company_id, user_id) do nothing;
  if not found then
    raise exception 'La invitación ya no está disponible.';
  end if;
  delete from public.company_invitations where company_id = target_company and email = account_email;
end
$function$;
CREATE OR REPLACE FUNCTION public.can_follow_customer(target_company uuid, target_customer text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.company_access(target_company) is not null and exists (
    select 1 from public.customers where company_id = target_company and internal_id = target_customer
  )
$function$;
CREATE OR REPLACE FUNCTION private.valid_followup_upload(path text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.customers c
    where c.company_id::text = split_part(path, '/', 1)
      and c.internal_id = split_part(path, '/', 2)
      and split_part(path, '/', 3) = auth.uid()::text
      and split_part(path, '/', 4) ~ '^[0-9a-f-]{36}$'
      and length(path) - length(replace(path, '/', '')) = 3
      and private.company_access(c.company_id) is not null
  )
$function$;
CREATE OR REPLACE FUNCTION public.save_customer_followup(target_company uuid, target_customer text, note_body text, activity_due timestamp with time zone, activity_assignee uuid, file_path text, file_name text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;
CREATE OR REPLACE FUNCTION public.share_customer_notification(target_company uuid, target_customer text, note_body text, reminder_due timestamp with time zone, file_path text, file_name text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;
CREATE OR REPLACE FUNCTION public.customer_notifications_inbox(target_company uuid, show_completed boolean)
 RETURNS TABLE(id uuid, customer_name text, body text, due_at timestamp with time zone, completed_at timestamp with time zone, created_at timestamp with time zone, attachment_path text, attachment_name text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;
CREATE OR REPLACE FUNCTION public.complete_customer_notification(target_company uuid, target_notification uuid)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;
CREATE OR REPLACE FUNCTION private.copy_invited_operational_roles()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  select i.operational_roles, i.additional_role_ids, i.additional_locations
    into new.operational_roles, new.additional_role_ids, new.additional_locations
  from public.company_invitations i where i.company_id = new.company_id
    and i.email = lower(new.email) and i.role_id = new.role_id and i.expires_at > now();
  new.operational_roles := coalesce(new.operational_roles, '{}');
  new.additional_role_ids := coalesce(new.additional_role_ids, '{}');
  new.additional_locations := coalesce(new.additional_locations, '{}');
  return new;
end
$function$;
CREATE TRIGGER copy_invited_operational_roles BEFORE INSERT ON public.company_members FOR EACH ROW EXECUTE FUNCTION private.copy_invited_operational_roles();
