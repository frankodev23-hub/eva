begin;

create table private.eva_driver_extra_receipts (
  company_id uuid not null references public.companies(id),
  id uuid not null,
  day date not null,
  sheet_id text not null,
  row_key text not null,
  customer_id text not null,
  driver_id uuid not null,
  reported_at timestamptz not null default clock_timestamp(),
  total_cents bigint not null check(total_cents>0),
  method text not null check(method in ('cash','check','transfer','invoice','other')),
  check_number text,
  reference text,
  notes text not null,
  state text not null default 'pending' check(state in ('pending','approved','rejected')),
  version integer not null default 1,
  primary key(company_id,id)
);
create unique index eva_extra_unique_check on private.eva_driver_extra_receipts(company_id,customer_id,lower(check_number)) where method='check' and state<>'rejected';
create unique index eva_extra_unique_transfer on private.eva_driver_extra_receipts(company_id,customer_id,lower(reference)) where method='transfer' and state<>'rejected';
create index eva_extra_by_sheet on private.eva_driver_extra_receipts(company_id,day,sheet_id);
create table private.eva_driver_extra_allocations (
  company_id uuid not null,
  receipt_id uuid not null,
  invoice_id text not null,
  invoice_number text not null,
  official_cents bigint not null check(official_cents>0),
  reported_cents bigint not null check(reported_cents>0 and reported_cents<=official_cents),
  checked_cents bigint check(checked_cents>=0 and checked_cents<=official_cents),
  primary key(company_id,receipt_id,invoice_id),
  foreign key(company_id,receipt_id) references private.eva_driver_extra_receipts(company_id,id)
);
create index eva_extra_invoice_claim on private.eva_driver_extra_allocations(company_id,invoice_id);
create table private.eva_driver_extra_evidence (
  company_id uuid not null,receipt_id uuid not null,name text not null,mime text not null,content bytea not null,
  primary key(company_id,receipt_id),foreign key(company_id,receipt_id) references private.eva_driver_extra_receipts(company_id,id)
);
create table private.eva_driver_extra_audit (
  company_id uuid not null,receipt_id uuid not null,version integer not null,
  actor uuid not null,at timestamptz not null default clock_timestamp(),action text not null,details jsonb not null,
  primary key(company_id,receipt_id,version),foreign key(company_id,receipt_id) references private.eva_driver_extra_receipts(company_id,id)
);

alter table private.eva_driver_extra_receipts enable row level security;
alter table private.eva_driver_extra_allocations enable row level security;
alter table private.eva_driver_extra_evidence enable row level security;
alter table private.eva_driver_extra_audit enable row level security;
revoke all on private.eva_driver_extra_receipts,private.eva_driver_extra_allocations,private.eva_driver_extra_evidence,private.eva_driver_extra_audit from public,anon,authenticated,service_role;

create function private.eva_extra_receipt_customer(c uuid,d date,s text,r text)
returns text language plpgsql stable set search_path='' as $$
declare customer text;
begin
  if not exists(select from private.eva_201_release_gates where company_id=c and extra_receipts)
     or d is distinct from (now() at time zone 'America/New_York')::date
     or not exists(select from private.eva_employee_permissions(c,auth.uid()) p where p.workspace='driver')
     or not exists(select from public.driver_delivery_stops(c,d) stop where (stop.sheet_id,stop.row_key)=(s,r)) then
    raise exception using errcode='42501',message='Parada fuera del alcance operativo del conductor.';
  end if;
  select x.customer_id into strict customer from private.assigned_driver_stop_customer(c,d,s,r) x;
  return customer;
exception when no_data_found or too_many_rows then
  raise exception using errcode='42501',message='La parada no identifica un cliente único.';
end $$;

create function private.eva_extra_receipt_candidates(c uuid,d date,s text,customer text)
returns table(id text,number text,issued date,due date,original_cents bigint,balance_cents bigint,days_late integer)
language sql stable set search_path='' as $$
  select i.internal_id,i.payload->>'document_number',doc.issued,doc.due,
    (doc.original*100)::bigint,(doc.balance*100)::bigint,
    case when doc.due>=doc.issued then greatest(0,d-doc.due) end
  from eva_sync.publication_pilot p
  join eva_sync.open_balance_seen v on (v.company_id,v.source,v.last_seen_run)=(c,'openInvoices',p.run_id)
  join eva_sync.invoices i on (i.company_id,i.internal_id)=(c,v.internal_id)
  cross join lateral (select
    private.legacy_route_date(i.payload->>'transaction_date') issued,
    private.legacy_route_date(i.payload->>'due_date') due,
    eva_sync.ev_numeric(i.payload->>'amount') original,
    eva_sync.ev_numeric(v.amount_remaining) balance) doc
  where (p.company_id,p.source)=(c,'openInvoices') and p.published_at between now()-interval '48 hours' and now()
    and i.payload->>'customer_id'=customer and i.payload->>'currency'='USD'
    and eva_sync.ev_modified(i.payload->>'last_modified_at')=v.modified
    and doc.issued<=d and doc.balance>0 and doc.original>=doc.balance and doc.original<=9999999999.99
    and doc.balance=round(doc.balance,2) and doc.original=round(doc.original,2)
    and i.payload->>'document_number' ~ '^INV[0-9]+$'
    and not eva_sync.document_excluded(c,'invoice',i.internal_id)
    and not exists(select from private.delivery_sheets f cross join lateral jsonb_array_elements(f.sheet->'rows') stop
      where (f.company_id,f.route_day)=(c,d)
        and (stop->>'invoiceId'=i.internal_id or stop->>'document'=i.payload->>'document_number'))
    and not exists(select from public.driver_delivery_results r
      where r.company_id=c and upper(btrim(r.invoice))=i.payload->>'document_number'
        and r.amount>0 and r.updated_at>=p.published_at)
    and not exists(select from private.eva_driver_extra_allocations a
      join private.eva_driver_extra_receipts e on (e.company_id,e.id)=(a.company_id,a.receipt_id)
      where (a.company_id,a.invoice_id)=(c,i.internal_id) and e.state in ('pending','approved'))
  order by doc.issued,i.internal_id
$$;

create function public.eva_driver_extra_invoices(c uuid,d date,s text,r text)
returns jsonb language sql stable security definer set search_path='' as $$
  with permitted as materialized (select private.eva_extra_receipt_customer(c,d,s,r) customer)
  select coalesce(jsonb_agg(to_jsonb(x) order by x.issued,x.id),'[]'::jsonb)
  from permitted cross join lateral (select * from private.eva_extra_receipt_candidates(c,d,s,customer) limit 100) x
$$;

create function public.eva_report_driver_extra_receipt(c uuid,d date,s text,r text,request_id uuid,report jsonb)
returns integer language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare customer text; previous integer; item jsonb; candidate record; target_id text;
 amount bigint; total bigint; allocated bigint:=0; entry_count integer; notices integer; followup uuid;
 method text:=report->>'method'; check_number text:=nullif(btrim(report->>'check'),'');
 reference text:=nullif(btrim(report->>'reference'),''); notes text:=coalesce(report->>'notes','');
 filename text:=report#>>'{evidence,name}'; mime text:=report#>>'{evidence,mime}'; content bytea;
begin
  customer:=private.eva_extra_receipt_customer(c,d,s,r);
  if method is null or method not in ('cash','check','transfer','invoice','other')
    or (method='check') is distinct from (check_number is not null)
    or (method='transfer' and reference is null)
    or length(coalesce(check_number,''))>100 or length(coalesce(reference,''))>200 or length(notes)>2000
    or coalesce(report->>'total_cents','') !~ '^[1-9][0-9]{0,11}$'
    or jsonb_typeof(report->'allocations') is distinct from 'array' then
    raise exception using errcode='22023',message='Datos del cobro inválidos.';
  end if;
  total:=(report->>'total_cents')::bigint;
  entry_count:=jsonb_array_length(report->'allocations');
  if entry_count not between 1 and 20 or entry_count<>(select count(distinct x->>'invoice_id') from jsonb_array_elements(report->'allocations') x) then
    raise exception using errcode='22023',message='Selecciona de una a veinte facturas sin duplicados.';
  end if;
  if report->'evidence' is not null and report->'evidence'<>'null'::jsonb then
    if mime is null or mime not in ('image/jpeg','image/png','application/pdf') or filename is null
      or length(filename) not between 1 and 180 or filename ~ '[[:cntrl:]/\\]'
      or length(coalesce(report#>>'{evidence,content}','')) not between 4 and 1398104 then
      raise exception using errcode='22023',message='Comprobante inválido.';
    end if;
    content:=decode(report#>>'{evidence,content}','base64');
    if octet_length(content) not between 1 and 1048576 or not(case mime
      when 'image/jpeg' then substring(content from 1 for 3)=decode('ffd8ff','hex')
      when 'image/png' then substring(content from 1 for 8)=decode('89504e470d0a1a0a','hex')
      else substring(content from 1 for 5)=decode('255044462d','hex') end) then
      raise exception using errcode='23514',message='Formato del comprobante inválido.';
    end if;
  end if;
  previous:=private.eva_claim_event(c,request_id,jsonb_build_array('driver_extra_receipt',d,s,r,report));
  if previous is not null then return previous; end if;
  perform 1 from public.billing_route_folders f where f.company_id=c and f.route_date=d for update;
  perform pg_advisory_xact_lock(hashtextextended(c::text||':extra-receipt:'||customer,0));
  perform pg_advisory_xact_lock(hashtextextended(c::text||':driver-invoice-payment:'||(i.payload->>'document_number'),0))
    from eva_sync.invoices i
    join jsonb_array_elements(report->'allocations') x on x->>'invoice_id'=i.internal_id
    where i.company_id=c and i.payload->>'customer_id'=customer
    order by i.payload->>'document_number';
  perform 1 from eva_sync.invoices i
    join jsonb_array_elements(report->'allocations') x on x->>'invoice_id'=i.internal_id
    join eva_sync.open_balance_seen seen on (seen.company_id,seen.source,seen.internal_id)=(c,'openInvoices',i.internal_id)
    where i.company_id=c and i.payload->>'customer_id'=customer
    order by i.internal_id for share of i,seen;
  if private.eva_extra_receipt_customer(c,d,s,r) is distinct from customer then
    raise exception using errcode='42501',message='La asignación de la parada cambió.';
  end if;
  insert into private.eva_driver_extra_receipts
    (company_id,id,day,sheet_id,row_key,customer_id,driver_id,total_cents,method,check_number,reference,notes)
  values(c,request_id,d,s,r,customer,auth.uid(),total,method,check_number,reference,notes);
  for item in select value from jsonb_array_elements(report->'allocations') loop
    target_id:=item->>'invoice_id';
    if coalesce(item->>'cents','') !~ '^[1-9][0-9]{0,11}$' then
      raise exception using errcode='22023',message='Importe aplicado inválido.';
    end if;
    amount:=(item->>'cents')::bigint;
    select * into candidate from private.eva_extra_receipt_candidates(c,d,s,customer) x where x.id=target_id;
    if not found or amount>candidate.balance_cents then
      raise exception using errcode='23514',message='La factura no está disponible o el importe supera el saldo oficial.';
    end if;
    allocated:=allocated+amount;
    insert into private.eva_driver_extra_allocations(company_id,receipt_id,invoice_id,invoice_number,official_cents,reported_cents)
      values(c,request_id,target_id,candidate.number,candidate.balance_cents,amount);
  end loop;
  if allocated<>total then raise exception using errcode='23514',message='El total recibido debe coincidir con las aplicaciones.'; end if;
  if content is not null then insert into private.eva_driver_extra_evidence values(c,request_id,filename,mime,content); end if;
  insert into private.eva_driver_extra_audit(company_id,receipt_id,version,actor,action,details)
  values(c,request_id,1,auth.uid(),'reported',jsonb_build_object('total_cents',total,'method',method,'allocations',report->'allocations'));
  insert into public.customer_followups(company_id,internal_id,body,shared_notification,kind)
  values(c,customer,format('Cobro adicional pendiente de revisión · %s · %s USD',d,total::numeric/100),true,'note') returning public.customer_followups.id into followup;
  insert into public.customer_notifications(followup_id,company_id,recipient_id)
  select followup,c,u.user_id from private.eva_driver_followup_recipients(c,customer) u
  where u.receives_calendar and u.user_id<>auth.uid();
  get diagnostics notices=row_count;
  return private.eva_finish_event(c,request_id,notices);
end $$;

create function private.eva_extra_receipt_reviewer(c uuid, customer text)
returns boolean language sql stable set search_path='' as $$
  select exists(select from private.eva_employee_permissions(c,auth.uid()) p
    join public.customers x on (x.company_id,x.internal_id)=(c,customer)
    where p.workspace<>'driver' and (p.access_level in ('owner','admin') or (p.collections and x.location_key=any(p.locations))))
$$;

create function public.eva_extra_receipts_review_page(c uuid, d date)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(to_jsonb(receipt) order by receipt.reported_at desc),'[]'::jsonb)
  from (
    select e.*,coalesce(x.fields->>'Company Name',x.fields->>'Name',e.customer_id) customer,
      dr.driver_label driver,exists(select from private.eva_driver_extra_evidence f where (f.company_id,f.receipt_id)=(c,e.id)) has_evidence,
      (select jsonb_agg(jsonb_build_object('number',a.invoice_number,'invoice_id',a.invoice_id,'official',a.official_cents,
        'reported',a.reported_cents,'checked',a.checked_cents) order by a.invoice_number)
       from private.eva_driver_extra_allocations a where (a.company_id,a.receipt_id)=(c,e.id)) allocations
    from private.eva_driver_extra_receipts e join public.customers x on (x.company_id,x.internal_id)=(c,e.customer_id)
    left join private.eva_route_dispatch dr on (dr.company_id,dr.day,dr.sheet_id)=(c,e.day,e.sheet_id)
    where (e.company_id,e.day)=(c,d) and private.eva_extra_receipt_reviewer(c,e.customer_id)
    order by e.reported_at desc,e.id limit 100
  ) receipt
$$;

create function public.eva_review_extra_receipt(c uuid, receipt uuid, expected integer, decision text, reason text, checked jsonb)
returns integer language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare original private.eva_driver_extra_receipts%rowtype;
  invoice record; cents bigint; total_checked bigint:=0; affected integer; changes jsonb;
begin
  select * into original from private.eva_driver_extra_receipts e where (e.company_id,e.id)=(c,receipt) for update;
  if not found or original.driver_id=auth.uid() or not private.eva_extra_receipt_reviewer(c,original.customer_id) then
    raise exception using errcode='42501',message='Cobro fuera de tu alcance de revisión.';
  end if;
  if original.version is distinct from expected or original.state<>'pending' then
    raise exception using errcode='40001',message='El cobro ya cambió. Recarga antes de revisar.';
  end if;
  if decision is null or decision not in ('approved','rejected') or length(coalesce(reason,''))>500
    or jsonb_typeof(checked) is distinct from 'object' then
    raise exception using errcode='22023',message='Datos de revisión inválidos.';
  end if;
  for invoice in select * from private.eva_driver_extra_allocations a where (a.company_id,a.receipt_id)=(c,receipt) loop
    if checked ? invoice.invoice_id and coalesce(checked->>invoice.invoice_id,'') !~ '^[0-9]{1,12}$' then
      raise exception using errcode='22023',message='Importe comprobado inválido.';
    end if;
    cents:=coalesce((checked->>invoice.invoice_id)::bigint,invoice.reported_cents);
    if cents>invoice.official_cents then raise exception using errcode='23514',message='Importe comprobado superior al saldo observado.'; end if;
    total_checked:=total_checked+cents;
    if decision='approved' then
      update private.eva_driver_extra_allocations a set checked_cents=cents
        where (a.company_id,a.receipt_id,a.invoice_id)=(c,receipt,invoice.invoice_id);
    end if;
  end loop;
  if (decision='approved' and total_checked=0) or
    ((decision='rejected' or exists(select from private.eva_driver_extra_allocations a
      where (a.company_id,a.receipt_id)=(c,receipt) and a.checked_cents is distinct from a.reported_cents))
      and length(btrim(coalesce(reason,'')))<3) then
    raise exception using errcode='22023',message='Registra un importe válido y un motivo para las diferencias o el rechazo.';
  end if;
  update private.eva_driver_extra_receipts e set state=decision,version=version+1 where (e.company_id,e.id)=(c,receipt)
    returning e.version into affected;
  select jsonb_object_agg(a.invoice_id,a.checked_cents) into changes from private.eva_driver_extra_allocations a
  where (a.company_id,a.receipt_id)=(c,receipt);
  insert into private.eva_driver_extra_audit(company_id,receipt_id,version,actor,action,details)
    values(c,receipt,affected,auth.uid(),decision,jsonb_build_object('reason',reason,'checked',changes));
  return affected;
end $$;

create function public.eva_extra_receipt_file(c uuid, receipt uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('name',f.name,'mime',f.mime,'content',encode(f.content,'base64'))
  from private.eva_driver_extra_evidence f join private.eva_driver_extra_receipts e on (e.company_id,e.id)=(f.company_id,f.receipt_id)
  where (e.company_id,e.id)=(c,receipt) and private.eva_extra_receipt_reviewer(c,e.customer_id)
$$;

create function public.eva_driver_extra_receipts_summary(c uuid,d date,s text)
returns jsonb language sql stable security definer set search_path='' as $$
  with scope as materialized (
    select distinct r.sheet_id from public.driver_route_day(c,d) r where r.sheet_id=s
      and exists(select from private.eva_employee_permissions(c,auth.uid()) p where p.workspace='driver')
  ), scheduled as (
    select sum((stop->>'amount')::numeric*100) cents from scope
    join private.delivery_sheets f on (f.company_id,f.route_day,f.sheet->>'id')=(c,d,scope.sheet_id)
    cross join lateral jsonb_array_elements(f.sheet->'rows') stop
    where stop->>'kind'='INVOICE' and stop->>'amount' ~ '^[0-9]{1,12}(\.[0-9]{1,2})?$'
  ), eligible as materialized (
    select e.method,e.total_cents
    from private.eva_driver_extra_receipts e
    where (e.company_id,e.day,e.sheet_id,e.driver_id)=(c,d,s,auth.uid()) and e.state<>'rejected'
      and exists(select from scope)
  ), methods as (
    select method,sum(total_cents) cents from eligible group by method
  )
  select jsonb_build_object('cents',coalesce((select sum(cents) from methods),0),
    'scheduled_cents',(select cents from scheduled),
    'methods',coalesce((select jsonb_object_agg(method,cents) from methods),'{}'::jsonb))
$$;

create function private.eva_guard_driver_existing_extra_receipt()
returns trigger language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare document text:=upper(btrim(new.invoice));
begin
  if coalesce(new.amount,0)<=0 then return new; end if;
  if tg_op='UPDATE' and (old.amount,old.invoice,old.payment) is not distinct from (new.amount,new.invoice,new.payment)
    then return new; end if;
  if document ~ '^[0-9]+$' then document:='INV'||document; end if;
  perform pg_advisory_xact_lock(hashtextextended(new.company_id::text||':driver-invoice-payment:'||document,0));
  if exists(select from private.eva_driver_extra_allocations a
    join private.eva_driver_extra_receipts e on (e.company_id,e.id)=(a.company_id,a.receipt_id)
    where a.company_id=new.company_id and a.invoice_number=document and e.state in ('pending','approved')) then
    raise exception using errcode='23514',message='Esta factura ya tiene un cobro adicional registrado en EVA.';
  end if;
  return new;
end
$$;
revoke all on function private.eva_guard_driver_existing_extra_receipt() from public,anon,authenticated,service_role;
create trigger eva_guard_driver_existing_extra_receipt before insert or update of amount,invoice,payment on public.driver_delivery_results
for each row execute function private.eva_guard_driver_existing_extra_receipt();

revoke all on function private.eva_extra_receipt_customer(uuid,date,text,text),private.eva_extra_receipt_candidates(uuid,date,text,text),
  private.eva_extra_receipt_reviewer(uuid,text),public.eva_driver_extra_invoices(uuid,date,text,text),
  public.eva_report_driver_extra_receipt(uuid,date,text,text,uuid,jsonb),public.eva_extra_receipts_review_page(uuid,date),
  public.eva_review_extra_receipt(uuid,uuid,integer,text,text,jsonb),public.eva_extra_receipt_file(uuid,uuid),
  public.eva_driver_extra_receipts_summary(uuid,date,text)
from public,anon,authenticated,service_role;
grant execute on function public.eva_driver_extra_invoices(uuid,date,text,text),
  public.eva_report_driver_extra_receipt(uuid,date,text,text,uuid,jsonb),public.eva_extra_receipts_review_page(uuid,date),
  public.eva_review_extra_receipt(uuid,uuid,integer,text,text,jsonb),public.eva_extra_receipt_file(uuid,uuid),
  public.eva_driver_extra_receipts_summary(uuid,date,text)
to authenticated;
notify pgrst,'reload schema';
commit;
