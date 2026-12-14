begin;
set local lock_timeout='2s';

create table private.eva_route_access_rollback(signature text primary key, definition text not null);
revoke all on private.eva_route_access_rollback from public,anon,authenticated,service_role;
insert into private.eva_route_access_rollback
select signature,pg_get_functiondef(signature::regprocedure) from unnest(array[
  'private.eva_driver_route_matches(uuid,date,text,text,text,uuid)','private.eva_audit_delivery()',
  'public.eva_driver_event(uuid,date,text,text,text,text,timestamptz,uuid)','private.eva_push_authorized(private.eva_push_jobs)'
]) signature;

create table if not exists private.eva_route_cancellations(
  company_id uuid not null, day date not null, sheet_id text not null,
  driver_id uuid, resource_id uuid, actor_id uuid, cancelled_at timestamptz not null default clock_timestamp()
);
create index if not exists eva_route_cancellations_lookup on private.eva_route_cancellations(company_id,day,sheet_id);
revoke all on private.eva_route_cancellations from public,anon,authenticated,service_role;
insert into private.eva_route_cancellations(company_id,day,sheet_id,driver_id,cancelled_at)
select n.company_id,n.day,n.sheet_id,n.recipient,n.created_at from private.eva_route_notices n where n.event='cancelled'
  and not exists(select from private.eva_route_cancellations x where (x.company_id,x.day,x.sheet_id)=(n.company_id,n.day,n.sheet_id));

create or replace function private.eva_record_route_cancellation()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into private.eva_route_cancellations(company_id,day,sheet_id,driver_id,resource_id,actor_id)
  values(old.company_id,old.day,old.sheet_id,old.driver_id,old.resource_id,auth.uid());
  return old;
end $$;
drop trigger if exists eva_record_route_cancellation on private.eva_route_dispatch;
create trigger eva_record_route_cancellation after delete on private.eva_route_dispatch
for each row execute function private.eva_record_route_cancellation();

do $$
declare ddl text; anchor text:='private.driver_sheet_matches(c,linked,sheet_driver)';
begin
  select definition into strict ddl from private.eva_route_access_rollback
    where signature='private.eva_driver_route_matches(uuid,date,text,text,text,uuid)';
  if strpos(ddl,'private.eva_route_cancellations')>0 then return; end if;
  if strpos(ddl,anchor)=0 then raise exception 'Definición de rutas inesperada'; end if;
  execute replace(ddl,anchor,'(not exists(select from private.eva_route_cancellations x
    where (x.company_id,x.day,x.sheet_id)=(c,d,s)) and private.driver_sheet_matches(c,linked,sheet_driver))');
end $$;

create function private.eva_protect_delivery_correction()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if (to_jsonb(new)-'updated_at')=(to_jsonb(old)-'updated_at') then return new; end if;
  if coalesce(old.amount,0)>0 or old.payment not in ('pending','unpaid') then
    raise exception 'El registro contiene un cobro. Solicita una corrección autorizada a Cobranzas.' using errcode='42501';
  end if;
  if nullif(current_setting('eva.delivery_correction_reason',true),'') is null
    or (to_jsonb(new)-array['outcome','notes','updated_at']) is distinct from (to_jsonb(old)-array['outcome','notes','updated_at']) then
    raise exception 'Usa la corrección de entrega con motivo para conservar el historial y las evidencias.' using errcode='42501';
  end if;
  return new;
end $$;
create trigger eva_protect_delivery_correction before update on public.driver_delivery_results
for each row execute function private.eva_protect_delivery_correction();

create or replace function private.eva_audit_delivery()
returns trigger language plpgsql security definer set search_path='' as $$
declare correction text;
begin
  if tg_op='UPDATE' and to_jsonb(old)-'updated_at' = to_jsonb(new)-'updated_at' then return new; end if;
  correction:=case when tg_op='UPDATE' then current_setting('eva.delivery_correction_reason',true) end;
  insert into private.eva_route_activity(company_id,day,sheet_id,row_key,actor_id,driver_id,kind,details)
  values(new.company_id,new.delivery_day,new.sheet_id,new.row_key,auth.uid(),new.driver_id,
    case when correction is null then 'delivery' else 'delivery_corrected' end,
    jsonb_build_object('invoice',new.invoice,'outcome',new.outcome,'payment',new.payment,'amount',new.amount,
      'returned',new.returned,'complaint',new.complaint,'notes',new.notes,'receipt_name',new.receipt_name) ||
      case when correction is null then '{}'::jsonb else jsonb_build_object('previous_outcome',old.outcome,'previous_notes',old.notes,'reason',correction) end);
  return new;
end $$;

create function public.eva_correct_delivery(c uuid,d date,s text,r text,new_outcome text,new_notes text,reason text,request_id uuid)
returns integer language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare entry public.driver_delivery_results%rowtype; customer text; followup uuid; sent integer; prior integer;
begin
  if new_outcome is null or new_outcome not in ('delivered','partial','failed')
    or length(btrim(coalesce(reason,''))) not between 3 and 500 or length(coalesce(new_notes,''))>2000
  then raise exception 'Selecciona el estado y explica el motivo de la corrección.'; end if;
  perform 1 from public.billing_route_folders f where f.company_id=c and f.id in (
    select sh.id from private.delivery_sheets sh where sh.company_id=c and sh.route_day=d and sh.sheet->>'id'=s
  ) for update;
  if not exists(select from public.driver_delivery_stops(c,d) stop where (stop.sheet_id,stop.row_key)=(s,r)) then
    raise exception 'La parada no pertenece a tu ruta vigente.' using errcode='42501';
  end if;
  prior:=private.eva_claim_event(c,request_id,jsonb_build_array('delivery_correction',d,s,r,new_outcome,new_notes,reason));
  if prior is not null then return prior; end if;
  select x.* into strict entry from public.driver_delivery_results x
  where (x.company_id,x.delivery_day,x.sheet_id,x.row_key,x.driver_id)=(c,d,s,r,auth.uid()) for update;
  if (entry.outcome,entry.notes) is not distinct from (new_outcome,new_notes) then return private.eva_finish_event(c,request_id,0); end if;
  perform set_config('eva.delivery_correction_reason',btrim(reason),true);
  update public.driver_delivery_results x set outcome=new_outcome,notes=new_notes,updated_at=clock_timestamp()
    where (x.company_id,x.delivery_day,x.sheet_id,x.row_key,x.driver_id)=(c,d,s,r,auth.uid());
  customer:=(select x.customer_id from private.assigned_driver_stop_customer(c,d,s,r) x);
  if customer is null then return private.eva_finish_event(c,request_id,0); end if;
  insert into public.customer_followups(company_id,internal_id,body,shared_notification,kind)
    values(c,customer,concat_ws(' · ','Corrección de entrega',entry.invoice,entry.outcome||' → '||new_outcome,btrim(reason)),true,'note') returning id into followup;
  update private.eva_route_activity a set followup_id=followup where a.id=(
    select b.id from private.eva_route_activity b where (b.company_id,b.day,b.sheet_id,b.row_key,b.driver_id,b.kind)=
      (c,d,s,r,auth.uid(),'delivery_corrected') order by b.id desc limit 1);
  insert into public.customer_notifications(followup_id,company_id,recipient_id)
    select followup,c,x.user_id from private.eva_driver_followup_recipients(c,customer) x where x.user_id<>auth.uid();
  get diagnostics sent=row_count;
  return private.eva_finish_event(c,request_id,sent);
exception when no_data_found then raise exception 'No hay una entrega propia para corregir.' using errcode='42501';
end $$;

do $$
declare ddl text;
begin
  select definition into strict ddl from private.eva_route_access_rollback
    where signature='public.eva_driver_event(uuid,date,text,text,text,text,timestamptz,uuid)';
  if strpos(ddl,'''en_route'',''rescheduled'',''promise'',''issue'',''return''')=0
    or strpos(ddl,'get diagnostics sent=')=0 then raise exception 'Definición de actividades inesperada'; end if;
  ddl:=replace(ddl,'''en_route'',''rescheduled'',''promise'',''issue'',''return''',
    '''en_route'',''rescheduled'',''promise'',''issue'',''return'',''arrival'',''message'',''rejected'',''finished''');
  ddl:=replace(ddl,'action in (''issue'',''return'')','action in (''issue'',''return'',''message'',''rejected'')');
  ddl:=replace(ddl,'if action=''promise'' and customer is null','if action in (''promise'',''message'') and customer is null');
  ddl:=replace(ddl,'when ''return'' then','when ''arrival'' then ''Llegada al cliente'' when ''message'' then ''Mensaje del conductor''
    when ''rejected'' then ''Entrega rechazada'' when ''finished'' then ''Actividad finalizada'' when ''return'' then');
  ddl:=replace(ddl,'where r.user_id<>auth.uid();','where r.user_id<>auth.uid() and (action<>''message'' or r.receives_sales);');
  execute ddl;
  select definition into strict ddl from private.eva_route_access_rollback
    where signature='private.eva_push_authorized(private.eva_push_jobs)';
  if strpos(ddl,'private.eva_employee_customer_access(job.company_id,f.internal_id,job.recipient)')=0 then
    raise exception 'Definición de destinatarios push inesperada'; end if;
  execute replace(ddl,'private.eva_employee_customer_access(job.company_id,f.internal_id,job.recipient)',
    '(case when exists(select from private.eva_route_activity a where (a.company_id,a.followup_id)=(f.company_id,f.id))
      then exists(select from private.eva_driver_followup_recipients(f.company_id,f.internal_id) x where x.user_id=job.recipient)
      else private.eva_employee_customer_access(job.company_id,f.internal_id,job.recipient) end)');
end $$;

revoke all on function private.eva_record_route_cancellation(),private.eva_protect_delivery_correction(),
  public.eva_correct_delivery(uuid,date,text,text,text,text,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.eva_correct_delivery(uuid,date,text,text,text,text,text,uuid) to authenticated;

create function private.eva_delivery_document_customer(c uuid, document_row jsonb)
returns text language sql stable set search_path='' as $$
  select coalesce(
    case document_row->>'kind'
      when 'INVOICE' then (select i.payload->>'customer_id' from eva_sync.invoices i
        where (i.company_id,i.internal_id,i.payload->>'document_number')=(c,document_row->>'invoiceId',document_row->>'document'))
      when 'CREDIT' then (select i.payload->>'customer_id' from eva_sync.credit_memos i
        where (i.company_id,i.internal_id,i.payload->>'document_number')=(c,document_row->>'invoiceId',document_row->>'document'))
    end,
    (select h.document->>'customerId' from public.eva_transaction_archive h
      where (h.company_id,h.kind,h.record_id,h.document->>'number')=(c,lower(document_row->>'kind'),document_row->>'invoiceId',document_row->>'document')))
$$;

create function public.eva_driver_stop_card(c uuid,d date,s text,r text)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'customer',x.customer,'address',coalesce(customer.fields->>'Shipping Address',customer.fields->>'Billing Address',
      x.fields->>'Shipping Address',x.fields->>'Billing Address'),
    'phone',coalesce(customer.fields->>'Phone',customer.fields->>'Main Phone',x.fields->>'Phone',x.fields->>'Main Phone'),
    'seller',coalesce(rep.seller,customer.fields->>'Sales Rep'),'documents',docs.documents)
  from public.driver_route_day(c,d) x
  join private.delivery_sheets f on (f.company_id,f.route_day,f.sheet->>'id')=(c,d,s)
  join lateral jsonb_array_elements(f.sheet->'rows') selected on selected->>'key'=r
  left join public.customers customer on (customer.company_id,customer.internal_id)=(c,private.eva_delivery_document_customer(c,selected))
  left join lateral public.eva_driver_rep_contact(c,d,s,r) rep on true
  cross join lateral (
    select jsonb_agg(jsonb_build_object('number',doc->>'document','type',doc->>'kind','order',ord) order by ord) documents
    from jsonb_array_elements(f.sheet->'rows') with ordinality items(doc,ord)
    where doc->>'kind' in ('INVOICE','CREDIT') and (doc->>'key'=r or
      (customer.internal_id is not null and private.eva_delivery_document_customer(c,doc)=customer.internal_id))
  ) docs
  where (x.sheet_id,x.row_key)=(s,r)
$$;

create function public.eva_seller_delivery_day(c uuid,d date)
returns table(customer text,document text,route text,driver text,vehicle text,outcome text,payment text,
  amount numeric,last_activity timestamptz,event text,notes text,promise_due text)
language sql stable security definer set search_path='' set statement_timeout='3s' as $$
  with viewer as materialized (
    select p.* from private.eva_employee_permissions(c,auth.uid()) p
    where p.sales_rep_key is not null and cardinality(p.locations)>0 and exists(
      select from public.company_members m join public.company_roles role on role.company_id=m.company_id
        and (role.id=m.role_id or role.id=any(m.additional_role_ids))
      where (m.company_id,m.user_id)=(c,auth.uid()) and m.active and private.role_assignment(role.name)='sales')
  )
  select stop->>'customer',stop->>'document',f.sheet#>>'{header,route}',
    coalesce(driver_catalog.display_name,a.driver_label,f.sheet#>>'{header,driver}'),
    f.sheet#>>'{header,vehicle}',result.outcome,result.payment,result.amount,
    greatest(result.updated_at,activity.recorded_at),activity.kind,activity.details->>'notes',promise.details->>'due'
  from viewer v
  join private.delivery_sheets f on f.company_id=c and f.route_day=d
  join private.eva_route_dispatch a on (a.company_id,a.day,a.sheet_id)=(c,d,f.sheet->>'id')
  left join public.route_catalog driver_catalog on (driver_catalog.company_id,driver_catalog.resource_id)=(c,a.resource_id)
  cross join lateral jsonb_array_elements(f.sheet->'rows') with ordinality stops(stop,ord)
  join public.customers x on (x.company_id,x.internal_id)=(c,private.eva_delivery_document_customer(c,stop))
    and x.sales_rep_key=v.sales_rep_key and x.location_key=any(v.locations)
  left join lateral (
    select z.outcome,z.payment,z.amount,z.updated_at from public.driver_delivery_results z
    where (z.company_id,z.delivery_day,z.sheet_id,z.row_key,z.invoice)=(c,d,a.sheet_id,stop->>'key',stop->>'document')
    order by z.updated_at desc limit 1
  ) result on true
  left join lateral (
    select z.recorded_at,z.kind,z.details from private.eva_route_activity z
    where (z.company_id,z.day,z.sheet_id,z.row_key)=(c,d,a.sheet_id,stop->>'key') and z.kind<>'delivery_notice'
    order by z.id desc limit 1
  ) activity on true
  left join lateral (
    select z.details from private.eva_route_activity z
    where (z.company_id,z.day,z.sheet_id,z.row_key)=(c,d,a.sheet_id,stop->>'key') and z.kind='promise'
    order by z.id desc limit 1
  ) promise on true
  where stop->>'kind'='INVOICE' and d between (now() at time zone 'America/New_York')::date-31
    and (now() at time zone 'America/New_York')::date+31
  order by f.sheet_order,stops.ord
$$;

revoke all on function private.eva_delivery_document_customer(uuid,jsonb),public.eva_driver_stop_card(uuid,date,text,text),
  public.eva_seller_delivery_day(uuid,date) from public,anon,authenticated,service_role;
grant execute on function public.eva_driver_stop_card(uuid,date,text,text),public.eva_seller_delivery_day(uuid,date) to authenticated;
commit;
