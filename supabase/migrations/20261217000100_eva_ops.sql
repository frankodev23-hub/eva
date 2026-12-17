begin;
set local lock_timeout='1s';
set local statement_timeout='15s';
CREATE OR REPLACE FUNCTION public.eva_seller_delivery_comment_index(c uuid, d date)
 RETURNS TABLE(sheet_id text, document text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '3s'
AS $function$
  with viewer as materialized (
    select p.* from private.eva_employee_permissions(c,auth.uid()) p
    where p.sales_rep_key is not null and cardinality(p.locations)>0 and exists(
      select from public.company_members m join public.company_roles role on role.company_id=m.company_id
        and (role.id=m.role_id or role.id=any(m.additional_role_ids))
      where (m.company_id,m.user_id)=(c,auth.uid()) and m.active and private.role_assignment(role.name)='sales')
  )
  select distinct x.sheet_id,x.invoice
  from viewer v
  join private.eva_route_comments x on (x.company_id,x.day)=(c,d)
  join public.customers customer on (customer.company_id,customer.internal_id)=(c,x.customer_id)
    and customer.sales_rep_key=v.sales_rep_key and customer.location_key=any(v.locations)
  where d between (now() at time zone 'America/New_York')::date-31 and (now() at time zone 'America/New_York')::date+31
    and x.body ~ '[^[:space:]]' and private.eva_route_comment_read(c,d,x.sheet_id,x.row_key,x.customer_id,x.invoice)
$function$
;
CREATE OR REPLACE FUNCTION public.eva_presence_directory(c uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not coalesce(private.company_access(c) in ('owner','admin'),false) then raise insufficient_privilege; end if;
  return (select jsonb_build_object('checkedAt',now(),'users',coalesce(jsonb_agg(to_jsonb(row) order by row.name,row.id),'[]'))
  from (
    select m.user_id as id,
      coalesce(nullif(btrim(u.raw_user_meta_data->>'full_name'),''),nullif(btrim(u.raw_user_meta_data->>'name'),''),nullif(btrim(m.email),''),'') name,
      r.name as role, m.customer_location as location, u.last_sign_in_at as "lastSignIn",
      p.last_active as "lastActivity", p.device, p.browser, coalesce(p.sessions,'[]') as sessions,
      exists(select 1 from private.eva_presence_days d where (d.company_id,d.user_id,d.day)=(c,m.user_id,(now() at time zone 'America/New_York')::date)) as "connectedToday"
    from public.company_members m join public.company_roles r on (r.company_id,r.id)=(m.company_id,m.role_id)
    join auth.users u on u.id=m.user_id
    left join lateral (
      select max(s.last_active) last_active,
        (array_agg(s.device order by s.last_seen desc,s.tab_id))[1] device,
        (array_agg(s.browser order by s.last_seen desc,s.tab_id))[1] browser,
        jsonb_agg(jsonb_build_object('lastSeen',s.last_seen,'lastActive',s.last_active))
          filter(where s.last_seen>now()-interval '5 minutes') sessions
      from private.eva_presence_sessions s where (s.company_id,s.user_id)=(c,m.user_id)
    ) p on true
    where m.company_id=c and m.active
  ) row);
end $function$
;
CREATE OR REPLACE FUNCTION public.eva_save_logistics_resource_edit(c uuid, resource uuid, resource_kind text, resource_name text, location text, enabled boolean, vehicle_plate text, customary_driver uuid, linked_employee uuid, reassign boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '2s'
AS $function$
declare current_row public.route_catalog%rowtype; ref text; employee_locations text[]; previous_employee uuid;
begin
  resource_name:=btrim(resource_name);
  location:=nullif(btrim(location),'');
  vehicle_plate:=nullif(upper(btrim(vehicle_plate)),'');
  if resource_kind not in ('driver','vehicle') or resource_name is null or length(resource_name) not between 1 and 120
    or (resource_kind='driver' and location is null) or length(location)>120 or enabled is null or length(coalesce(vehicle_plate,''))>24
    or (resource_kind='driver' and (vehicle_plate is not null or customary_driver is not null))
    or (resource_kind='vehicle' and linked_employee is not null)
  then raise exception 'Datos de logística inválidos'; end if;
  if not private.eva_logistics_location(c,location) or not (coalesce(private.is_location_admin(c),false)
    or (linked_employee is null and reassign is false and exists(
      select from private.eva_employee_permissions(c,auth.uid()) p where p.billing)))
  then raise exception 'Sin permiso para administrar este registro' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(c::text||':logistics',0));
  if resource is not null then
    select * into current_row from public.route_catalog r
    where (r.company_id,r.resource_id,r.kind)=(c,resource,resource_kind) for update;
    if not found or not private.eva_logistics_location(c,current_row.territory) then
      raise exception 'Registro fuera de tu alcance' using errcode='42501';
    end if;
  end if;
  if not coalesce(private.is_location_admin(c),false) and resource_kind='driver'
    and resource is not null and private.location_key(current_row.territory) is distinct from private.location_key(location)
    and exists(select from public.driver_route_assignments a where (a.company_id,a.resource_id)=(c,resource))
    then raise insufficient_privilege; end if;
  if exists(select from public.route_catalog r where r.company_id=c and r.kind=resource_kind
    and r.resource_id is distinct from resource and private.location_key(coalesce(r.display_name,r.label))=private.location_key(resource_name)
    and (resource_kind='driver' or private.location_key(r.territory) is not distinct from private.location_key(location)))
  then raise exception 'Ya existe un registro con ese nombre'; end if;
  if customary_driver is not null and not exists(select from public.route_catalog r
    where (r.company_id,r.resource_id,r.kind)=(c,customary_driver,'driver') and r.resource_active
      and (location is null or private.location_key(r.territory)=private.location_key(location)))
  then raise exception 'El conductor habitual debe estar activo en la misma locación'; end if;
  ref:=coalesce(current_row.label,resource_name);

  if resource_kind='vehicle' and exists(select from public.route_catalog r
    where r.company_id=c and r.kind='vehicle' and r.resource_id is distinct from resource
      and private.location_key(r.label)=private.location_key(ref)
      and (location is null or nullif(btrim(r.territory),'') is null)) then
    raise exception 'Ya existe un vehículo con esa referencia.';
  end if;
  if resource is null then
    insert into public.route_catalog(company_id,kind,label,territory,display_name,resource_active,plate,usual_driver_id)
    values(c,resource_kind,ref,location,resource_name,enabled,vehicle_plate,customary_driver)
    returning resource_id into resource;
  else
    update public.route_catalog r set territory=location,display_name=resource_name,resource_active=enabled,
      plate=vehicle_plate,usual_driver_id=customary_driver where (r.company_id,r.resource_id)=(c,resource);
  end if;

  if resource_kind='driver' and private.is_location_admin(c) then perform private.eva_change_driver_account(c,resource,linked_employee,reassign); end if;
  return resource;
end $function$
;
CREATE OR REPLACE FUNCTION private.eva_invoice_document_filtered(c uuid, k text, kind text, first_day date, last_day date, page integer, filter text, opts jsonb)
 RETURNS TABLE(id text, document jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with allowed as materialized (
    select x.fields from public.customers x where (x.company_id,x.internal_id)=(c,k)
      and $3 in ('invoice','credit') and (private.field_workspace(c) in ('seller','management')
        or (private.field_workspace(c)<>'driver'
          and exists(select from private.eva_employee_permissions(c,auth.uid()) p where (p.collections or p.billing))))
      and private.customer_quick_financial_access(c,k)
  ), unique_names as (
    select distinct alias.key from allowed a cross join lateral (
      values(private.followup_name_key(a.fields->>'Name')),(private.followup_name_key(a.fields->>'Company Name'))
    ) alias(key) where nullif(alias.key,'') is not null and not exists (
      select from public.customers x where x.company_id=c and x.internal_id<>k
        and alias.key in (private.followup_name_key(x.fields->>'Name'),private.followup_name_key(x.fields->>'Company Name'))
    )
  ), synced as materialized (
    select i.internal_id id,i.payload from allowed cross join eva_sync.invoices i
    where $3='invoice' and i.company_id=c and i.payload->>'customer_id'=k
    union all
    select i.internal_id,i.payload from allowed cross join eva_sync.credit_memos i
    where $3='credit' and i.company_id=c and i.payload->>'customer_id'=k
  ), financial as materialized (
    select s.id,private.eva_sync_document($3,s.id,s.payload) || jsonb_build_object('memo',nullif(s.payload->>'memo','')) doc,
      private.eva_customer_history_date(s.payload->>'transaction_date') issued
    from synced s
    union all
    select a.record_id,a.document || jsonb_build_object('memo',coalesce(a.document->>'memo',a.document->>'comments')),a.transaction_date
    from allowed cross join public.eva_transaction_archive a
    where a.company_id=c and a.kind=$3 and (a.document->>'customerId'=k or
      (nullif(a.document->>'customerId','') is null and private.followup_name_key(a.document->>'customer') in(select key from unique_names)))
      and not exists(select from eva_sync.invoices i where $3='invoice' and (i.company_id,i.internal_id)=(c,a.record_id))
      and not exists(select from eva_sync.credit_memos m where $3='credit' and (m.company_id,m.internal_id)=(c,a.record_id))
  ), source as (
    select f.id,f.doc,f.issued from financial f
    union all
    select h.doc::text,jsonb_build_object('id',h.doc::text,'kind',$3,'number',n.value,'date',d.value,
      'customerId',k,'customer',coalesce(a.fields->>'Company Name',a.fields->>'Name'),
      'status',s.value,'currency',cur.value,'location',loc.value,'source','commercial'),
      private.eva_customer_history_date(d.value)
    from allowed a
    join eva_compact.sales_details_header h on h.company_id=c
      and h.customer_id=case when k~'^[0-9]{1,18}$' then k::bigint end
    join eva_compact.dictionary n on (n.company_id,n.id)=(c,h.document_number)
    join eva_compact.dictionary d on (d.company_id,d.id)=(c,h.transaction_date)
    left join eva_compact.dictionary s on (s.company_id,s.id)=(c,h.status)
    left join eva_compact.dictionary cur on (cur.company_id,cur.id)=(c,h.currency)
    left join eva_compact.dictionary loc on (loc.company_id,loc.id)=(c,h.location)
    where n.value ilike (case when $3='invoice' then 'INV%' else 'CM%' end)
      and not exists(select from financial f where f.id=h.doc::text)
      and not exists(select from eva_sync.invoices i where $3='invoice' and (i.company_id,i.internal_id)=(c,h.doc::text))
      and not exists(select from eva_sync.credit_memos m where $3='credit' and (m.company_id,m.internal_id)=(c,h.doc::text))
  )
  select s.id,case when private.general_sales_locations(c) is null then s.doc
    else private.general_sales_invoice(s.doc)||jsonb_build_object('kind',$3,'memo',s.doc->>'memo','source',s.doc->>'source') end from source s
  where (private.general_sales_locations(c) is null or private.general_sales_location_allowed(c,s.doc->>'location'))
    and (first_day is null or s.issued>=first_day) and (last_day is null or s.issued<=last_day)
    and not exists(select from eva_sync.document_exclusions x
      where (x.company_id,x.document_type,x.internal_id)=(c,$3,s.id))
    and case filter
      when 'open' then case when s.doc->>'balance'~'^-?[0-9]{1,12}$' then (s.doc->>'balance')::bigint>0 else false end
      when 'paid' then lower(regexp_replace(btrim(coalesce(s.doc->>'status','')),'^.*: *','')) in
        ('paid','paid in full','pagada en su totalidad','pagado en su totalidad')
      when 'overdue' then case when s.doc->>'balance'~'^-?[0-9]{1,12}$' then (s.doc->>'balance')::bigint>0 else false end and
        private.eva_customer_history_date(s.doc->>'due') < (now() at time zone 'America/New_York')::date
      when 'available' then private.eva_operational_credit(s.doc,s.issued)
      when 'unavailable' then not private.eva_operational_credit(s.doc,s.issued)
      else filter='all' end

  and (nullif(opts->>'reference','') is null or strpos(private.eva_document_number(s.doc->>'number'),private.eva_document_number(left(opts->>'reference',24)))>0)
  and (opts->>'dueFrom' is null or private.eva_customer_history_date(s.doc->>'due') >= (opts->>'dueFrom')::date)
  and (opts->>'dueTo' is null or private.eva_customer_history_date(s.doc->>'due') <= (opts->>'dueTo')::date)
  and (opts->>'amountMin' is null or (case when s.doc->>'amount' ~ '^-?[0-9]{1,16}(\.[0-9]{1,2})?$' then (case when $3='credit' then abs((s.doc->>'amount')::numeric) else (s.doc->>'amount')::numeric end) end) >= (opts->>'amountMin')::numeric)
  and (opts->>'amountMax' is null or (case when s.doc->>'amount' ~ '^-?[0-9]{1,16}(\.[0-9]{1,2})?$' then (case when $3='credit' then abs((s.doc->>'amount')::numeric) else (s.doc->>'amount')::numeric end) end) <= (opts->>'amountMax')::numeric)
  and (opts->>'balanceMin' is null or (case when s.doc->>'balance' ~ '^-?[0-9]{1,16}(\.[0-9]{1,2})?$' then (s.doc->>'balance')::numeric end) >= (opts->>'balanceMin')::numeric)
  and (opts->>'balanceMax' is null or (case when s.doc->>'balance' ~ '^-?[0-9]{1,16}(\.[0-9]{1,2})?$' then (s.doc->>'balance')::numeric end) <= (opts->>'balanceMax')::numeric)
  and (coalesce(opts->>'incomplete','false') <> 'true' or s.doc->>'amount' is null
       or s.doc->>'balance' is null or private.eva_customer_history_date(s.doc->>'due') is null)
  order by case opts->>'order' when 'issuedAsc' then s.issued end asc nulls last,
    case opts->>'order' when 'dueAsc' then private.eva_customer_history_date(s.doc->>'due') end asc nulls last,
    case opts->>'order' when 'amountDesc' then (case when s.doc->>'amount' ~ '^-?[0-9]{1,16}(\.[0-9]{1,2})?$' then (case when $3='credit' then abs((s.doc->>'amount')::numeric) else (s.doc->>'amount')::numeric end) end) end desc nulls last,
    case opts->>'order' when 'balanceDesc' then (case when s.doc->>'balance' ~ '^-?[0-9]{1,16}(\.[0-9]{1,2})?$' then (s.doc->>'balance')::numeric end) end desc nulls last,
    s.issued desc nulls last,s.id

  limit 26 offset greatest(0,least(page,10000))*25
$function$
;
create function public.eva_ops_credit_page(c uuid,k text,first_day date,last_day date,page integer,filter text,opts jsonb)
returns table(id text,document jsonb) language sql stable security definer set search_path='' as $$
select * from private.eva_invoice_document_filtered(c,k,'credit',first_day,last_day,page,filter,opts)
$$;
revoke all on function public.eva_ops_credit_page from public,anon;
grant execute on function public.eva_ops_credit_page to authenticated;
create index ops_invoice_number on eva_sync.invoices using gin(private.eva_document_number(payload->>'document_number') extensions.gin_trgm_ops);
create index ops_credit_number on eva_sync.credit_memos using gin(private.eva_document_number(payload->>'document_number') extensions.gin_trgm_ops);
create index ops_compact_number on eva_compact.dictionary using gin(private.eva_document_number(value) extensions.gin_trgm_ops) where field='document_number';
create index ops_header_number on eva_compact.sales_details_header(company_id,document_number);
CREATE OR REPLACE FUNCTION public.eva_ops_search(c uuid, exact_reference text, lookup_context text, page integer, category text)
 RETURNS TABLE(id text, kind text, document jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with permissions as materialized (
    select p.*, p.access_level in ('owner','admin') manager, private.eva_sales_seller(c) seller,
      case when lookup_context in ('billing','sales','collections') then lookup_context
        when p.access_level in ('owner','admin') or private.eva_sales_seller(c) or private.general_sales_locations(c) is not null then 'sales'
        when p.billing then 'billing' when p.collections then 'collections' end scope
    from private.eva_employee_permissions(c,auth.uid()) p where lookup_context in ('billing','sales','collections','general')
  ), reference as (
    select private.eva_document_number(exact_reference) value
    where length(exact_reference)<=64 and exists(select from permissions)
  ), keys as (
    select keys.kind,regexp_replace(value,'^(INV|CM)','') as bare_key
    from reference cross join (values ('invoice','INV'),('credit','CM')) keys(kind,prefix)
    where (category='all' or category=keys.kind) and value ~ '^(INV|CM)?[0-9]{1,18}$' and (value ~ '^[0-9]' or left(value,length(prefix))=prefix)
  ), candidates as materialized (
    select i.internal_id id,k.kind,private.eva_sync_document(k.kind,i.internal_id,i.payload) doc,true synced
    from keys k join eva_sync.invoices i on k.kind='invoice' and i.company_id=c
      and (i.internal_id=k.bare_key or private.eva_document_number(i.payload->>'document_number') like '%'||k.bare_key||'%')
    union all
    select i.internal_id,k.kind,private.eva_sync_document(k.kind,i.internal_id,i.payload),true
    from keys k join eva_sync.credit_memos i on k.kind='credit' and i.company_id=c
      and (i.internal_id=k.bare_key or private.eva_document_number(i.payload->>'document_number') like '%'||k.bare_key||'%')
    union all
    select a.record_id,k.kind,a.document,false
    from keys k join public.eva_transaction_archive a on a.company_id=c and a.kind=k.kind
      and (a.record_id=k.bare_key or private.eva_document_number(a.document->>'number') like '%'||k.bare_key||'%')
    where (a.kind<>'invoice' or not exists(select from eva_sync.invoices i where (i.company_id,i.internal_id)=(c,a.record_id)))
      and (a.kind<>'credit' or not exists(select from eva_sync.credit_memos i where (i.company_id,i.internal_id)=(c,a.record_id)))
    union all
    select h.doc::text,k.kind,jsonb_build_object('customerId',h.customer_id::text,'number',n.value,
      'date',dt.value,'status',st.value,'location',loc.value,'currency',cur.value),false
    from keys k join eva_compact.dictionary n on n.company_id=c and n.field='document_number'
      and n.value like (case k.kind when 'invoice' then 'INV%' else 'CM%' end)
    join eva_compact.sales_details_header h on (h.company_id,h.document_number)=(c,n.id)
    left join eva_compact.dictionary dt on (dt.company_id,dt.id)=(c,h.transaction_date)
    left join eva_compact.dictionary st on (st.company_id,st.id)=(c,h.status)
    left join eva_compact.dictionary loc on (loc.company_id,loc.id)=(c,h.location)
    left join eva_compact.dictionary cur on (cur.company_id,cur.id)=(c,h.currency)
    where (private.eva_document_number(n.value) like '%'||k.bare_key||'%' or h.doc::text=k.bare_key)
      and not exists(select from eva_sync.invoices i where (i.company_id,i.internal_id)=(c,h.doc::text))
      and not exists(select from eva_sync.credit_memos i where (i.company_id,i.internal_id)=(c,h.doc::text))
      and not exists(select from public.eva_transaction_archive a where (a.company_id,a.kind,a.record_id)=(c,k.kind,h.doc::text))
  ), authorized as (
    select d.*,p.manager,p.scope,x.internal_id customer_id,x.fields,
      coalesce(nullif(btrim(d.doc->>'location'),''),x.fields->>'Customer Location') location
    from candidates d cross join permissions p
    left join lateral (
      select customer.internal_id,customer.fields,customer.location_key,customer.sales_rep_key
      from public.customers customer where customer.company_id=c and
        (customer.internal_id=nullif(d.doc->>'customerId','') or (
          nullif(d.doc->>'customerId','') is null and nullif(private.followup_name_key(d.doc->>'customer'),'') is not null
          and private.followup_name_key(d.doc->>'customer') in
            (private.followup_name_key(customer.fields->>'Name'),private.followup_name_key(customer.fields->>'Company Name'))))
      order by customer.internal_id limit 2
    ) x on true
    where not eva_sync.document_excluded(c,d.kind,d.id)
      and (p.manager or (x.internal_id is not null and x.location_key=any(p.locations)
        and case p.scope when 'billing' then p.billing when 'collections' then p.collections
          when 'sales' then case when private.general_sales_locations(c) is not null
            then private.general_sales_location_allowed(c,d.doc->>'location')
            else p.seller and x.sales_rep_key=p.sales_rep_key and
              (nullif(btrim(d.doc->>'seller'),'') is null or private.location_key(d.doc->>'seller')=p.sales_rep_key) end
          else false end))
      and (nullif(d.doc->>'customerId','') is not null or not exists (
        select from public.customers other where other.company_id=c and other.internal_id<>x.internal_id
          and private.followup_name_key(d.doc->>'customer') in
            (private.followup_name_key(other.fields->>'Name'),private.followup_name_key(other.fields->>'Company Name'))
      ))
  )
  select a.id,a.kind,
    jsonb_build_object('id',a.id,'kind',a.kind,'customerId',a.customer_id,
      'number',a.doc->>'number','date',a.doc->>'date','currency',a.doc->>'currency',
      'amount',a.doc->'amount','balance',a.doc->'balance','status',a.doc->>'status',
      'due',a.doc->>'due','created',a.doc->>'created','modified',a.doc->>'modified','terms',a.doc->>'terms',
      'customer',coalesce(nullif(btrim(a.doc->>'customer'),''),nullif(a.fields->>'Company Name',''),a.fields->>'Name'),
      'seller',coalesce(nullif(btrim(a.doc->>'seller'),''),a.fields->>'Sales Rep'),
      'territory',coalesce(nullif(btrim(a.doc->>'territory'),''),a.fields->>'CAD Territory'),'location',a.location,
      'routeEligible',coalesce(a.scope='billing' and a.customer_id is not null
        and lower(btrim(a.doc->>'status'))='open'
        and private.eva_archive_document_access(c,a.doc||jsonb_build_object('customerId',a.customer_id,'location',a.location),a.kind)
        and (not a.synced or a.doc->>'currency'='USD')
        and case when a.doc->>'balance' ~ '^-?[0-9]{1,12}$' then abs((a.doc->>'balance')::bigint)>0 else false end
        and (a.kind<>'credit' or private.eva_operational_credit(a.doc,private.eva_customer_history_date(a.doc->>'date')))
        and (a.kind='credit' or lower(btrim(coalesce(nullif(a.doc->>'territory',''),a.fields->>'CAD Territory','')))<>'empleado'),false))
  from authorized a
  order by (private.eva_document_number(a.doc->>'number')=private.eva_document_number(exact_reference)
    or a.id=exact_reference or regexp_replace(private.eva_document_number(a.doc->>'number'),'^(INV|CM)','')=exact_reference) desc,
    a.kind,a.id
  limit 21 offset least(10000,greatest(0,page))*20
$function$;
revoke all on function public.eva_ops_search from public,anon;
grant execute on function public.eva_ops_search to authenticated;
commit;
