begin;
set local lock_timeout='2s';
create table private.eva_route_driver_details (
  company_id uuid not null, day date not null, sheet_id text not null, row_key text not null,
  driver_id uuid not null, invoice text not null, report_version timestamptz not null,
  version timestamptz not null, payment_state text not null check(payment_state in ('pending','paid','part_paid','unpaid')),
  check_number text, failure_reason text, promise_due date, reference text,
  primary key(company_id,day,sheet_id,row_key,driver_id,invoice)
);
alter table private.eva_route_driver_details enable row level security;
revoke all on private.eva_route_driver_details from public,anon,authenticated,service_role;

-- One operational review per original route result. No copy of the route or its accounting.
create table private.eva_route_reviews (
  company_id uuid not null, day date not null, sheet_id text not null, row_key text not null,
  driver_id uuid not null, invoice text not null, source_version timestamptz not null,
  version integer not null default 1, state text not null check (state in ('pending','reviewing','correction','approved','reopened')),
  checked_amount numeric(12,2) check(checked_amount>=0), checked_method text, checked_reference text,
  reviewer uuid, approved_at timestamptz, reason text,
  primary key(company_id,day,sheet_id,row_key,driver_id,invoice)
);
alter table private.eva_route_reviews enable row level security;
revoke all on private.eva_route_reviews from public,anon,authenticated,service_role;

create function private.eva_route_review_rows(c uuid, first_day date, last_day date, sheet_filter text default null, row_filter text default null)
returns table(day date,sheet_id text,row_key text,driver_id uuid,invoice text,customer_id text,customer text,
  location text,seller text,route text,sheet text,driver text,vehicle text,header jsonb,planned jsonb,
  outcome text,payment text,amount numeric,reference text,notes text,receipt_name text,source_version timestamptz,
  state text,version integer,checked_amount numeric,checked_method text,checked_reference text,
  reviewer uuid,approved_at timestamptz,reason text,can_review boolean,
  payment_state text,check_number text,promise_due date,failure_reason text,report_version timestamptz)
language sql stable security definer set search_path='' as $$
  with actor as materialized (
    select p.*,p.access_level in ('owner','admin') as admin
    from private.eva_employee_permissions(c,auth.uid()) p
  )
  select d.day,d.sheet_id,stop.doc->>'key',report.driver_id,stop.doc->>'document',x.internal_id,
    coalesce(nullif(x.fields->>'Company Name',''),x.fields->>'Name',x.internal_id),
    x.fields->>'Customer Location',x.fields->>'Sales Rep',f.sheet#>>'{header,route}',f.sheet->>'name',
    coalesce(driver_catalog.display_name,d.driver_label,f.sheet#>>'{header,driver}'),f.sheet#>>'{header,vehicle}',
    case when p.admin or p.collections or p.billing then
      jsonb_build_object('sellers',f.sheet#>>'{header,sellers}','mileage',f.sheet#>>'{header,mileage}',
        'fuel',f.sheet#>>'{header,fuel}','extras',f.sheet#>>'{header,extras}','territory',f.sheet#>>'{header,territory}')
      else '{}'::jsonb end,
    jsonb_build_object('kind',stop.doc->>'kind','date',stop.doc->>'date','amount',stop.doc->'amount',
      'payment',stop.doc->>'payment','check',stop.doc->>'check','received',stop.doc->>'received','comments',stop.doc->>'comments'),
    report.outcome,report.payment,report.amount,coalesce(detail.reference,report.payment_reference),report.notes,report.receipt_name,current_version.value,
    case when report.updated_at is null then null when rev.source_version=current_version.value then rev.state else 'pending' end,
    coalesce(rev.version,0),
    case when rev.source_version=current_version.value then rev.checked_amount end,
    case when rev.source_version=current_version.value then rev.checked_method end,
    case when rev.source_version=current_version.value then rev.checked_reference end,
    case when rev.source_version=current_version.value then rev.reviewer end,
    case when rev.source_version=current_version.value then rev.approved_at end,
    case when rev.source_version=current_version.value then rev.reason end,
    (p.admin or p.collections) and (report.driver_id is distinct from auth.uid()),
    detail.payment_state,detail.check_number,detail.promise_due,detail.failure_reason,report.updated_at
  from actor p join private.eva_route_dispatch d on d.company_id=c and d.day between first_day and last_day
  join private.delivery_sheets f on (f.company_id,f.route_day,f.sheet->>'id')=(c,d.day,d.sheet_id)
  cross join lateral jsonb_array_elements(f.sheet->'rows') stop(doc)
  join public.customers x on (x.company_id,x.internal_id)=(c,private.eva_delivery_document_customer(c,stop.doc))
  left join public.route_catalog driver_catalog on (driver_catalog.company_id,driver_catalog.resource_id)=(c,d.resource_id)
  left join lateral (
    select r.* from public.driver_delivery_results r
    where (r.company_id,r.delivery_day,r.sheet_id,r.row_key,r.invoice)=(c,d.day,d.sheet_id,stop.doc->>'key',stop.doc->>'document')
    order by r.updated_at desc,r.driver_id limit 1
  ) report on true
  left join private.eva_route_driver_details detail on
    (detail.company_id,detail.day,detail.sheet_id,detail.row_key,detail.driver_id,detail.invoice,detail.report_version)=
    (c,d.day,d.sheet_id,stop.doc->>'key',report.driver_id,report.invoice,report.updated_at)
  cross join lateral (select coalesce(detail.version,report.updated_at) value) current_version
  left join private.eva_route_reviews rev
    on (rev.company_id,rev.day,rev.sheet_id,rev.row_key,rev.driver_id,rev.invoice)=
       (c,d.day,d.sheet_id,stop.doc->>'key',report.driver_id,stop.doc->>'document')
  where (sheet_filter is null or d.sheet_id=sheet_filter) and (row_filter is null or stop.doc->>'key'=row_filter)
    and stop.doc->>'kind' in ('INVOICE','CREDIT')
    and (p.admin or (
      x.location_key=any(p.locations) and (p.collections or p.billing or
        (private.eva_sales_seller(c) and p.sales_rep_key=x.sales_rep_key))
    ))
$$;

create function public.eva_route_review_page(c uuid, first_day date, last_day date, filters jsonb, page integer)
returns jsonb language plpgsql stable security definer set search_path='' set statement_timeout='5s' as $$
declare result jsonb;
begin
  if first_day is null or last_day is null or last_day-first_day not between 0 and 31
    or page is null or page not between 0 and 4000 or jsonb_typeof(filters) is distinct from 'object' then
    raise exception using errcode='22023',message='Selecciona hasta 32 días y filtros válidos.';
  end if;
  select coalesce(jsonb_agg(to_jsonb(r) order by r.day desc,r.sheet_id,r.row_key),'[]'::jsonb) into result
  from (
    select * from private.eva_route_review_rows(c,first_day,last_day,nullif(filters->>'sheet','')) x
    where (nullif(filters->>'client','') is null or strpos(lower(x.customer),lower(filters->>'client'))>0)
      and (nullif(filters->>'location','') is null or x.location=filters->>'location')
      and (nullif(filters->>'seller','') is null or x.seller=filters->>'seller')
      and (nullif(filters->>'driver','') is null or x.driver=filters->>'driver')
      and (nullif(filters->>'vehicle','') is null or x.vehicle=filters->>'vehicle')
      and (nullif(filters->>'route','') is null or x.route=filters->>'route')
      and (nullif(filters->>'payment','') is null or x.payment=filters->>'payment')
      and (nullif(filters->>'outcome','') is null or coalesce(x.outcome,'pending')=filters->>'outcome')
      and (nullif(filters->>'state','') is null or
        (filters->>'state'='outstanding' and x.state in ('pending','reviewing','reopened','correction')) or x.state=filters->>'state')
    order by x.day desc,x.sheet_id,x.row_key limit 26 offset page*25
  ) r;
  return result;
end $$;

create function public.eva_save_route_reviews(c uuid, changes jsonb, request_id uuid)
returns integer language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare item jsonb; target record; old private.eva_route_reviews%rowtype; saved private.eva_route_reviews%rowtype;
  v_day date; sheet_key text; stop_key text; note text; method text; ref text; checked numeric;
  next_state text; operation text; action_count integer:=0; replay integer; followup uuid; role_name text;
begin
  select case when p.access_level in ('owner','admin') then p.access_level else 'collections' end
    into role_name from private.eva_employee_permissions(c,auth.uid()) p where p.access_level in ('owner','admin') or p.collections;
  if role_name is null then raise exception using errcode='42501',message='La revisión requiere permisos de Cobranzas.'; end if;
  if jsonb_typeof(changes) is distinct from 'array' then raise exception using errcode='22023',message='Selección inválida.'; end if;
  if jsonb_array_length(changes) not between 1 and 25 then raise exception using errcode='22023',message='Selecciona entre 1 y 25 entregas.'; end if;
  replay:=private.eva_claim_event(c,request_id,jsonb_build_array('route_review_v1',changes));
  if replay is not null then return replay; end if;
  for item in select value from jsonb_array_elements(changes) order by value->>'day',value->>'sheet_id',value->>'row_key'
  loop
    v_day:=(item->>'day')::date; sheet_key:=item->>'sheet_id'; stop_key:=item->>'row_key';
    if v_day is null or sheet_key is null or stop_key is null then raise exception using errcode='22023',message='Falta identificar la parada.'; end if;
    perform 1 from public.billing_route_folders f where f.company_id=c and f.id in (
      select sh.id from private.delivery_sheets sh where sh.company_id=c and sh.route_day=v_day and sh.sheet->>'id'=sheet_key
    ) order by f.id for update;
    select * into target from private.eva_route_review_rows(c,v_day,v_day,sheet_key,stop_key);
    if not found or target.can_review is not true or target.source_version is null then
      raise exception using errcode='42501',message='La parada no tiene una entrega revisable autorizada.';
    end if;
    -- Lock the source before comparing versions. Driver corrections use the same folder/row lock order.
    perform 1 from public.driver_delivery_results x
    where (x.company_id,x.delivery_day,x.sheet_id,x.row_key,x.driver_id,x.invoice,x.updated_at)=
      (c,v_day,sheet_key,stop_key,target.driver_id,target.invoice,target.report_version) for update;
    if not found or target.source_version is distinct from (item->>'source_version')::timestamptz
       or target.version is distinct from (item->>'version')::integer or target.driver_id is distinct from (item->>'driver_id')::uuid
       or target.invoice is distinct from item->>'invoice' then
      raise exception using errcode='40001',message='La entrega cambió. Recarga antes de revisar.';
    end if;
    select * into old from private.eva_route_reviews x where (x.company_id,x.day,x.sheet_id,x.row_key,x.driver_id,x.invoice)=
      (c,v_day,sheet_key,stop_key,target.driver_id,target.invoice) for update;
    if coalesce(old.version,0)<>target.version then raise exception using errcode='40001',message='La revisión cambió.'; end if;
    operation:=item->>'operation';
    note:=nullif(btrim(item->>'reason'),'');
    if length(note)>500 then raise exception using errcode='22023',message='El motivo admite hasta 500 caracteres.'; end if;
    next_state:=case
      when operation='start' and target.state in ('pending','reopened','correction') then 'reviewing'
      when operation='save' and target.state='reviewing' then 'reviewing'
      when operation='request' and target.state='reviewing' and length(note)>=3 then 'correction'
      when operation='reopen' and target.state='approved' and length(note)>=3 then 'reopened'
      when operation='approve' and target.state='reviewing' then 'approved' end;
    if next_state is null then raise exception using errcode='23514',message='La acción no corresponde al estado o requiere un motivo.'; end if;
    checked:=target.checked_amount; method:=target.checked_method; ref:=target.checked_reference;
    if operation in ('save','approve') then
      if item->>'checked_amount' is not null and item->>'checked_amount' !~ '^[0-9]{1,10}(\.[0-9]{1,2})?$' then
        raise exception using errcode='22023',message='Importe comprobado inválido.';
      end if;
      checked:=(item->>'checked_amount')::numeric; method:=nullif(btrim(item->>'checked_method'),''); ref:=nullif(btrim(item->>'checked_reference'),'');
      if length(ref)>200 or (method is not null and method not in ('cash','check','transfer','invoice','other'))
        or (coalesce(checked,0)>0 and method is null) or (coalesce(checked,0)=0 and (method is not null or ref is not null)) then
        raise exception using errcode='23514',message='Verifica el método, el importe y la referencia.';
      end if;
      if operation='approve' then
        if coalesce(target.payment_state,target.payment,'pending')='pending' then
          raise exception using errcode='23514',message='El estado del cobro está pendiente de registrar.';
        end if;
        if (coalesce(target.amount,0)>0 and checked is null) or (checked>0 and method in ('check','transfer') and ref is null) then
          raise exception using errcode='23514',message='Registra la comprobación y la referencia antes de aprobar.';
        end if;
        if (coalesce(target.amount,0)<>coalesce(checked,0)
          or (coalesce(checked,0)>0 and (method is distinct from target.payment or ref is distinct from target.reference)))
          and coalesce(length(note),0)<3 then
          raise exception using errcode='23514',message='Explica la diferencia antes de aprobar.';
        end if;
      end if;
    end if;
    insert into private.eva_route_reviews as review(company_id,day,sheet_id,row_key,driver_id,invoice,source_version,
      state,checked_amount,checked_method,checked_reference,reviewer,approved_at,reason)
    values(c,v_day,sheet_key,stop_key,target.driver_id,target.invoice,target.source_version,next_state,checked,method,ref,
      auth.uid(),case when next_state='approved' then clock_timestamp() end,note)
    on conflict(company_id,day,sheet_id,row_key,driver_id,invoice) do update
      set source_version=excluded.source_version,version=review.version+1,state=excluded.state,
      checked_amount=excluded.checked_amount,checked_method=excluded.checked_method,checked_reference=excluded.checked_reference,
      reviewer=excluded.reviewer,approved_at=excluded.approved_at,reason=excluded.reason returning * into saved;
    followup:=null;
    if operation in ('approve','reopen','request') then
      insert into public.customer_followups(company_id,internal_id,body,shared_notification,kind)
      values(c,target.customer_id,concat_ws(' · ',case operation when 'approve' then 'Revisión aprobada'
        when 'reopen' then 'Revisión reabierta' else 'Requiere corrección' end,target.invoice),true,'note')
      returning id into followup;
      insert into public.customer_notifications(followup_id,company_id,recipient_id)
      select followup,c,x.user_id from private.eva_driver_followup_recipients(c,target.customer_id) x
      where x.receives_sales and x.user_id<>auth.uid();
    end if;
    insert into private.eva_route_activity(company_id,day,sheet_id,row_key,actor_id,driver_id,followup_id,kind,details)
    values(c,v_day,sheet_key,stop_key,auth.uid(),target.driver_id,followup,'review_'||operation,
      jsonb_build_object('role',role_name,'before',case when old.version is not null then to_jsonb(old) end,'after',to_jsonb(saved),'reason',note));
    action_count:=action_count+1;
  end loop;
  return private.eva_finish_event(c,request_id,action_count);
end $$;

create table private.eva_route_comments (
  company_id uuid not null, id uuid not null, day date not null, sheet_id text not null, row_key text not null,
  customer_id text not null, invoice text not null, author uuid not null, author_name text not null,
  body text not null, created_at timestamptz not null default clock_timestamp(),
  primary key(company_id,id)
);
create index eva_route_comments_stop on private.eva_route_comments(company_id,day,sheet_id,row_key,created_at);
create table private.eva_route_comment_files (
  company_id uuid not null, comment_id uuid not null, position integer not null, name text not null,
  mime text not null, content bytea not null, primary key(company_id,comment_id,position),
  foreign key(company_id,comment_id) references private.eva_route_comments(company_id,id)
);
alter table private.eva_route_comments enable row level security;
alter table private.eva_route_comment_files enable row level security;
revoke all on private.eva_route_comments,private.eva_route_comment_files from public,anon,authenticated,service_role;

create function private.eva_route_comment_read(c uuid,d date,s text,r text,customer text,invoice text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select from private.eva_route_review_rows(c,d,d,s,r) target
    where (target.customer_id,target.invoice)=($5,$6))
  or exists(select from public.driver_delivery_stops(c,d) stop
    join private.assigned_driver_stop_customer(c,d,s,r) x on x.customer_id=$5
    where (stop.sheet_id,stop.row_key,stop.invoice)=(s,r,$6))
$$;

create function public.eva_route_comment_list(c uuid,d date,s text,r text)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(to_jsonb(com) order by com.created_at desc,com.id),'[]'::jsonb) from (
    select x.id,x.author,x.author_name,'driver' as role,x.body,x.created_at,
      coalesce((select jsonb_agg(jsonb_build_object('position',f.position,'name',f.name,'mime',f.mime) order by f.position)
        from private.eva_route_comment_files f where (f.company_id,f.comment_id)=(c,x.id)),'[]'::jsonb) files
    from private.eva_route_comments x where (x.company_id,x.day,x.sheet_id,x.row_key)=(c,d,s,r)
      and private.eva_route_comment_read(c,d,s,r,x.customer_id,x.invoice)
    order by x.created_at desc,x.id limit 100
  ) com
$$;

create function public.eva_route_comment_file(c uuid,comment uuid,part integer)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('name',f.name,'mime',f.mime,'content',encode(f.content,'base64'))
  from private.eva_route_comment_files f join private.eva_route_comments x on (x.company_id,x.id)=(f.company_id,f.comment_id)
  where (f.company_id,f.comment_id,f.position)=(c,comment,part)
    and private.eva_route_comment_read(c,x.day,x.sheet_id,x.row_key,x.customer_id,x.invoice)
$$;

create function public.eva_add_route_comment(c uuid,d date,s text,r text,body text,files jsonb,request_id uuid)
returns integer language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare stop record; customer text; replay integer; attachment jsonb; content bytea; mime text; label text;
  part integer:=0; followup uuid;
begin
  if d is distinct from (now() at time zone 'America/New_York')::date then
    raise exception using errcode='42501',message='Solo se permiten comentarios operativos del día.';
  end if;
  if jsonb_typeof(files) is distinct from 'array' or length(coalesce(body,''))>2000 then
    raise exception using errcode='22023',message='Comentario inválido.';
  end if;
  if jsonb_array_length(files)>5 or (nullif(btrim(body),'') is null and jsonb_array_length(files)=0) then
    raise exception using errcode='22023',message='Escribe un comentario o agrega hasta cinco archivos.';
  end if;
  perform 1 from public.billing_route_folders f where f.company_id=c and f.id in (
    select sh.id from private.delivery_sheets sh where sh.company_id=c and sh.route_day=d and sh.sheet->>'id'=s
  ) order by f.id for update;
  select * into stop from public.driver_delivery_stops(c,d) x where (x.sheet_id,x.row_key)=(s,r);
  customer:=(select x.customer_id from private.assigned_driver_stop_customer(c,d,s,r) x);
  if stop.invoice is null or customer is null or not exists(select from public.driver_delivery_results x
    where (x.company_id,x.delivery_day,x.sheet_id,x.row_key,x.driver_id,x.invoice)=(c,d,s,r,auth.uid(),stop.invoice)) then
    raise exception using errcode='42501',message='Guarda primero una entrega propia y vigente.';
  end if;
  replay:=private.eva_claim_event(c,request_id,jsonb_build_array('route_comment_v1',d,s,r,body,files));
  if replay is not null then return replay; end if;
  insert into private.eva_route_comments(company_id,id,day,sheet_id,row_key,customer_id,invoice,author,author_name,body)
  values(c,request_id,d,s,r,customer,stop.invoice,auth.uid(),
    coalesce((select d.driver_label from private.eva_route_dispatch d where (d.company_id,d.day,d.sheet_id)=(c,eva_add_route_comment.d,s)),'Driver'),
    coalesce(btrim(body),''));
  for attachment in select value from jsonb_array_elements(files)
  loop
    mime:=attachment->>'mime'; label:=attachment->>'name';
    if mime is null or mime not in ('image/jpeg','image/png','application/pdf') or label is null or length(label) not between 1 and 180
      or label ~ '[[:cntrl:]/\\]' or length(coalesce(attachment->>'content','')) not between 4 and 1398104 then
      raise exception using errcode='22023',message='El archivo no está permitido.';
    end if;
    content:=decode(attachment->>'content','base64');
    if octet_length(content) not between 1 and 1048576 or not(case mime
      when 'image/jpeg' then substring(content from 1 for 3)=decode('ffd8ff','hex')
      when 'image/png' then substring(content from 1 for 8)=decode('89504e470d0a1a0a','hex')
      else substring(content from 1 for 5)=decode('255044462d','hex') end) then
      raise exception using errcode='23514',message='El archivo no coincide con el formato declarado.';
    end if;
    part:=part+1;
    insert into private.eva_route_comment_files values(c,request_id,part,label,mime,content);
  end loop;
  insert into public.customer_followups(company_id,internal_id,body,shared_notification,kind)
  values(c,customer,'Comentario en entrega · '||stop.invoice,true,'note') returning id into followup;
  insert into private.eva_route_activity(company_id,day,sheet_id,row_key,actor_id,driver_id,followup_id,kind,details)
  values(c,d,s,r,auth.uid(),auth.uid(),followup,'route_comment',jsonb_build_object('comment',request_id,'files',part,'role','driver'));
  insert into public.customer_notifications(followup_id,company_id,recipient_id)
  select followup,c,x.user_id from private.eva_driver_followup_recipients(c,customer) x
  where x.user_id<>auth.uid() and (x.receives_sales or x.receives_calendar);
  return private.eva_finish_event(c,request_id,1);
end $$;

create function public.eva_route_review_history(c uuid,d date,s text,r text)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(to_jsonb(e) order by e.recorded_at desc),'[]'::jsonb)
  from (
    select a.kind,a.actor_id,a.recorded_at,a.details
    from private.eva_route_activity a
    where (a.company_id,a.day,a.sheet_id,a.row_key)=(c,d,s,r) and a.kind like 'review_%'
      and exists(select from private.eva_route_review_rows(c,d,d,s,r) x
        where (x.invoice,x.driver_id)=(a.details#>>'{after,invoice}',a.driver_id))
    order by a.id desc limit 100
  ) e
$$;

revoke all on function private.eva_route_review_rows(uuid,date,date,text,text),
  private.eva_route_comment_read(uuid,date,text,text,text,text),public.eva_route_review_page(uuid,date,date,jsonb,integer),
  public.eva_save_route_reviews(uuid,jsonb,uuid),public.eva_route_comment_list(uuid,date,text,text),
  public.eva_route_comment_file(uuid,uuid,integer),public.eva_add_route_comment(uuid,date,text,text,text,jsonb,uuid),
  public.eva_route_review_history(uuid,date,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.eva_route_review_page(uuid,date,date,jsonb,integer),public.eva_save_route_reviews(uuid,jsonb,uuid),
  public.eva_route_comment_list(uuid,date,text,text),public.eva_route_comment_file(uuid,uuid,integer),
  public.eva_add_route_comment(uuid,date,text,text,text,jsonb,uuid),public.eva_route_review_history(uuid,date,text,text) to authenticated;
create function public.eva_route_review_customer(c uuid,d date,s text,documents text[])
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('row_key',x.row_key,'invoice',x.invoice,'state',x.state,
    'outcome',x.outcome,'payment',x.payment,'amount',x.amount,'checked_amount',x.checked_amount,'reference',x.reference,
    'payment_state',x.payment_state,'promise_due',x.promise_due,'failure_reason',x.failure_reason)
    order by x.row_key),'[]'::jsonb)
  from private.eva_route_review_rows(c,d,d,s) x
  where s is not null and cardinality(documents) between 1 and 100 and x.invoice=any(documents)
$$;
revoke all on function public.eva_route_review_customer(uuid,date,text,text[]) from public,anon,authenticated,service_role;
grant execute on function public.eva_route_review_customer(uuid,date,text,text[]) to authenticated;
create function public.eva_route_driver_metadata(c uuid,d date,s text,r text)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('version',coalesce(m.version,x.updated_at),'payment_state',m.payment_state,'check_number',m.check_number,
    'failure_reason',m.failure_reason,'promise_due',m.promise_due,'reference',coalesce(m.reference,x.payment_reference),
    'review_state',case when v.source_version=coalesce(m.version,x.updated_at) then v.state when x.updated_at is not null then 'pending' end)
  from public.driver_delivery_stops(c,d) stop
  left join public.driver_delivery_results x on (x.company_id,x.delivery_day,x.sheet_id,x.row_key,x.driver_id,x.invoice)=
    (c,d,s,r,auth.uid(),stop.invoice)
  left join private.eva_route_reviews v on (v.company_id,v.day,v.sheet_id,v.row_key,v.driver_id,v.invoice)=(c,d,s,r,x.driver_id,x.invoice)
  left join private.eva_route_driver_details m on (m.company_id,m.day,m.sheet_id,m.row_key,m.driver_id,m.invoice,m.report_version)=
    (c,d,s,r,x.driver_id,x.invoice,x.updated_at)
  where (stop.sheet_id,stop.row_key)=(s,r)
$$;

create function public.eva_save_route_driver_report(c uuid,d date,s text,r text,expected timestamptz,patch jsonb,request_id uuid)
returns integer language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare pay_state text; method text; check_no text; failure text; ref text; promise date; replay integer;
  state text; amount numeric; result integer:=0; stop record; old public.driver_delivery_results%rowtype; inner_id uuid;
  details private.eva_route_driver_details%rowtype; financial_version timestamptz;
begin
  if d is distinct from (now() at time zone 'America/New_York')::date then
    raise exception using errcode='42501',message='Solo se pueden registrar entregas del día.';
  end if;
  if jsonb_typeof(patch) is distinct from 'object' then raise exception using errcode='22023',message='Informe inválido.';end if;
  perform 1 from public.billing_route_folders f where f.company_id=c and f.id in (
    select sh.id from private.delivery_sheets sh where sh.company_id=c and sh.route_day=d and sh.sheet->>'id'=s
  ) order by f.id for update;
  select * into stop from public.driver_delivery_stops(c,d) t where (t.sheet_id,t.row_key)=(s,r);
  if not found then raise exception using errcode='42501',message='La parada no pertenece al conductor.'; end if;
  replay:=private.eva_claim_event(c,request_id,jsonb_build_array('route_driver_v1',d,s,r,expected,patch));
  if replay is not null then return replay;end if;
  select * into old from public.driver_delivery_results x where (x.company_id,x.delivery_day,x.sheet_id,x.row_key,x.driver_id,x.invoice)=
    (c,d,s,r,auth.uid(),stop.invoice) for update;
  select * into details from private.eva_route_driver_details m where
    (m.company_id,m.day,m.sheet_id,m.row_key,m.driver_id,m.invoice,m.report_version)=(c,d,s,r,auth.uid(),stop.invoice,old.updated_at);
  if coalesce(details.version,old.updated_at) is distinct from expected then raise exception using errcode='40001',message='La entrega cambió. Recarga el registro.';end if;
  if expected is not null and coalesce(length(btrim(patch->>'reason')),0) not between 3 and 500 then
    raise exception using errcode='23514',message='Explica el motivo de la corrección.';
  end if;
  pay_state:=patch->>'payment_state'; method:=patch->>'payment'; state:=patch->>'outcome';
  check_no:=nullif(btrim(patch->>'check_number'),''); failure:=nullif(btrim(patch->>'failure_reason'),'');
  ref:=nullif(btrim(patch->>'reference'),''); promise:=(patch->>'promise_due')::date;
  if pay_state is null or pay_state not in ('pending','paid','part_paid','unpaid') or state is null
    or (state not in ('delivered','failed') and (state<>'partial' or old.outcome is distinct from 'partial'))
    or (state='failed' and coalesce(length(failure),0)<3) or length(failure)>500 or length(ref)>200 or length(check_no)>100
    or (promise is not null and (promise<d or pay_state not in ('pending','unpaid','part_paid'))) then
    raise exception using errcode='23514',message='Verifica estado, motivo y promesa.';
  end if;
  if pay_state in ('paid','part_paid') then
    if method is null or method not in ('cash','check','transfer','invoice','other')
      or coalesce(patch->>'amount','') !~ '^[0-9]{1,10}(\.[0-9]{1,2})?$'
      or (patch->>'amount')::numeric<=0 or (method='check' and check_no is null) or (method='transfer' and ref is null) then
      raise exception using errcode='23514',message='Registra el importe, método y referencia requerida.';
    end if;
    amount:=(patch->>'amount')::numeric;
    ref:=coalesce(ref,check_no);
  else method:=pay_state;amount:=null;ref:=null;check_no:=null;end if;
  inner_id:=md5(request_id::text||':route_driver_writer')::uuid;
  if expected is null then
    result:=public.eva_record_driver_delivery_once(c,d,s,r,state,method,amount,coalesce(patch->>'notes',''),true,true,
      patch->>'attachment',patch->>'attachment_type',patch->>'attachment_name',inner_id);
  elsif (old.outcome,old.payment,old.amount,coalesce(old.notes,'')) is distinct from (state,method,amount,coalesce(patch->>'notes',''))
    or patch->>'attachment' is not null then
    result:=public.eva_edit_driver_delivery(c,d,s,r,old.updated_at,
      patch||jsonb_build_object('payment',method,'amount',amount,'reference',old.payment_reference),inner_id);
  end if;
  select x.updated_at into strict financial_version from public.driver_delivery_results x
  where (x.company_id,x.delivery_day,x.sheet_id,x.row_key,x.driver_id,x.invoice)=(c,d,s,r,auth.uid(),stop.invoice)
  for update;
  insert into private.eva_route_driver_details as m values
    (c,d,s,r,auth.uid(),stop.invoice,financial_version,clock_timestamp(),pay_state,check_no,failure,promise,ref)
  on conflict (company_id,day,sheet_id,row_key,driver_id,invoice) do update set
    report_version=excluded.report_version,version=greatest(excluded.version,m.version+interval '1 microsecond'),
    payment_state=excluded.payment_state,check_number=excluded.check_number,failure_reason=excluded.failure_reason,
    promise_due=excluded.promise_due,reference=excluded.reference
  where (m.report_version,m.payment_state,m.check_number,m.failure_reason,m.promise_due,m.reference)
    is distinct from (excluded.report_version,excluded.payment_state,excluded.check_number,excluded.failure_reason,excluded.promise_due,excluded.reference);
  if found then
    insert into private.eva_route_activity(company_id,day,sheet_id,row_key,actor_id,driver_id,kind,details)
    values(c,d,s,r,auth.uid(),auth.uid(),'route_payment_metadata',
      jsonb_build_object('role','driver','before',jsonb_build_array(details.payment_state,details.check_number,
        details.failure_reason,details.promise_due,coalesce(details.reference,old.payment_reference)),
        'after',jsonb_build_array(pay_state,check_no,failure,promise,ref),'reason',patch->>'reason'));
  end if;
  return private.eva_finish_event(c,request_id,coalesce(result,0));
end $$;
revoke all on function public.eva_route_driver_metadata(uuid,date,text,text),
  public.eva_save_route_driver_report(uuid,date,text,text,timestamptz,jsonb,uuid) from public,anon,authenticated,service_role;
grant execute on function public.eva_route_driver_metadata(uuid,date,text,text),
  public.eva_save_route_driver_report(uuid,date,text,text,timestamptz,jsonb,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
