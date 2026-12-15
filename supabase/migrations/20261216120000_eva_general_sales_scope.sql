begin;
set local lock_timeout='2s';
do $guard$
declare item record;
begin
 for item in select * from (values
  ('private.eva_exact_document_rows(uuid,text,text)','75f2877831742abd33a461333fb4142a'),
  ('public.eva_document_print_detail(uuid,text,text,text,text)','9e6d7d9c2a0a2724d34d8c5c2c08331a'),
  ('public.eva_customer_document_page(uuid,text,text,date,date,integer,text)','713366a3f38d52051c1d093ba90b0d44'),
  ('public.read_eva_seller_sales_archive(uuid,date,date)','eef67d8d7b0ce4b5dcad9bac693c6d79'),
  ('public.read_eva_customer_documents(uuid,text,text,integer)','c830befb66d96c8b22136686c532c820'),
  ('private.catalog_customer_page(uuid,text,integer,boolean)','64562dfe02f1c84fb73fddf3707d9928'),
  ('public.update_employee_with_assignment(uuid,uuid,uuid,text,text,boolean)','e13c17199cfc992549463bf14c71cd5b'),
  ('private.eva_employee_customer_keys(uuid,uuid,text,text)','460548e0c3351150da8feb9e98878e93'),
  ('private.sales_visit_access(uuid,text,text,boolean)','c00f76e8024f355d6708cb329be454df'),
  ('private.eva_archive_document_access(uuid,jsonb,text)','4d6ee72c059fbf7b23ea7a525724f130'),
  ('public.read_eva_sales_archive(uuid,date,date)','e6d21a0ab95ddc0092dffde3dd554c78'),
  ('eva_compact.eva_report_rows(uuid,date,date)','b32dc48a020d0fcd9aafbbaeade551bb'),
  ('eva_compact.eva_report_page_rows(uuid,date,date,jsonb,text,integer)','2a0bbb724a40d610664bdcdb6740b5bf'),
  ('public.eva_sales_products(uuid,date,date,jsonb)','7f5fb5ee540f8b3b205b49b42838e68b'),
  ('public.eva_sales_summary(uuid,date,date,date,date,jsonb)','1cece24e551816df82664f9ff1b0c128')
 ) expected(signature,hash) loop
   if md5(pg_get_functiondef(to_regprocedure(item.signature))) is distinct from item.hash then
     raise exception 'Definición publicada distinta en %',item.signature;
   end if;
 end loop;
end $guard$;

create table private.eva_general_sales_rollback(signature text primary key, original text not null, installed text);
revoke all on private.eva_general_sales_rollback from public,anon,authenticated,service_role;
insert into private.eva_general_sales_rollback(signature,original)
select signature,pg_get_functiondef(signature::regprocedure)
from (values
  ('private.eva_exact_document_rows(uuid,text,text)'),
  ('public.eva_document_print_detail(uuid,text,text,text,text)'),
  ('public.eva_customer_document_page(uuid,text,text,date,date,integer,text)'),
  ('public.read_eva_seller_sales_archive(uuid,date,date)'),
  ('public.read_eva_customer_documents(uuid,text,text,integer)'),
  ('private.catalog_customer_page(uuid,text,integer,boolean)'),
  ('public.update_employee_with_assignment(uuid,uuid,uuid,text,text,boolean)'),
  ('private.eva_employee_customer_keys(uuid,uuid,text,text)'),
  ('private.sales_visit_access(uuid,text,text,boolean)'),
  ('private.eva_archive_document_access(uuid,jsonb,text)'),
  ('public.read_eva_sales_archive(uuid,date,date)'),
  ('eva_compact.eva_report_rows(uuid,date,date)'),
  ('eva_compact.eva_report_page_rows(uuid,date,date,jsonb,text,integer)'),
  ('public.eva_sales_products(uuid,date,date,jsonb)'),
  ('public.eva_sales_summary(uuid,date,date,date,date,jsonb)')
) functions(signature);

create function private.general_sales_locations(c uuid)
returns text[] language sql stable security definer set search_path='' as $$
  select private.eva_sales_location_keys(c,p.locations)
  from private.eva_employee_permissions(c,auth.uid()) p
  where p.access_level='employee' and exists (
    select from public.company_members m join public.company_roles r on r.company_id=m.company_id
      and (r.id=m.role_id or r.id=any(m.additional_role_ids))
    where (m.company_id,m.user_id)=(c,auth.uid()) and m.active
      and private.role_assignment(r.name)='sales_management'
  )
$$;

create function private.general_sales_location_allowed(c uuid, location text)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(private.location_key(location)=any(private.general_sales_locations(c)),false)
$$;

create function private.general_sales_invoice(invoice jsonb)
returns jsonb language sql immutable set search_path='' as $$
  select coalesce(jsonb_object_agg(key,value),'{}'::jsonb) from jsonb_each(invoice)
  where key=any(array['id','number','date','amount','balance','customer','customerId','seller','location','route','paymentMethod','status','due','currency'])
$$;
revoke all on function private.general_sales_locations(uuid),private.general_sales_location_allowed(uuid,text),
  private.general_sales_invoice(jsonb) from public,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.update_employee_with_assignment(target_company uuid, employee uuid, target_role uuid, target_location text, target_sales_rep text, employee_active boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor text := private.lock_company_management(target_company);
  assigned_location text;
  previous_location text;
  assigned_rep text;
  previous_rep text;
  previous_role uuid;
  assignment text;
begin
  if not private.assignable_role(target_company, target_role, actor) then
    raise exception 'Ese rol no se puede asignar.';
  end if;
  select customer_location, sales_rep, role_id into previous_location, previous_rep, previous_role
    from public.company_members where company_id = target_company and user_id = employee;
  select private.role_assignment(name) into assignment from public.company_roles
    where company_id = target_company and id = target_role;
  if assignment = 'sales' then
    if not employee_active and previous_role = target_role and private.location_key(target_sales_rep) is null then
      assigned_rep := previous_rep;
    else
      assigned_rep := private.resolve_sales_rep(target_company, target_sales_rep, previous_rep);
    end if;
  elsif assignment = 'location' or (assignment = 'sales_management' and nullif(btrim(target_location),'') is not null) then
    if not employee_active and previous_role = target_role and private.location_key(target_location) is null then
      assigned_location := previous_location;
    else
      assigned_location := private.resolve_customer_location(target_company, target_location, previous_location);
    end if;
  end if;
  update public.company_members m
  set role_id = target_role, customer_location = assigned_location, sales_rep = assigned_rep, active = employee_active
  from public.company_roles r
  where m.company_id = target_company and m.user_id = employee
    and r.company_id = m.company_id and r.id = m.role_id
    and (r.access_level = 'employee' or (r.access_level = 'admin' and actor = 'owner'));
  if not found then
    raise exception 'No puedes modificar el acceso de este miembro.';
  end if;
end
$function$;

CREATE OR REPLACE FUNCTION private.eva_employee_customer_keys(target_company uuid, target_user uuid, location_key text, sales_rep_key text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select from private.eva_employee_permissions(target_company,target_user) p
    where case p.workspace
      when 'management' then p.access_level in ('owner','admin') or eva_employee_customer_keys.location_key=any(p.locations)
      when 'seller' then p.sales_rep_key = eva_employee_customer_keys.sales_rep_key and eva_employee_customer_keys.location_key = any(p.locations)
      when 'driver' then false
      else location_key = any(p.locations)
    end
  )
$function$;

CREATE OR REPLACE FUNCTION private.sales_visit_access(target_company uuid, seller text, location text, write_access boolean)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.company_members m join public.company_roles r on r.company_id=m.company_id and r.id=m.role_id
    where m.company_id=target_company and m.user_id=auth.uid() and m.active and (
      (r.access_level in ('owner','admin') or (not write_access and private.general_sales_location_allowed(target_company,location)))
      or (private.field_workspace(target_company)='seller' and nullif(btrim(m.sales_rep),'') is not null
          and private.followup_name_key(m.sales_rep)=private.followup_name_key(seller))
      or (not write_access and private.field_workspace(target_company)='other' and ('collections'=any(m.operational_roles) or private.followup_name_key(r.name)='cuentas por cobrar')
          and location=any(array_append(m.additional_locations,m.customer_location)))
    )
  )
$function$;

CREATE OR REPLACE FUNCTION private.eva_archive_document_access(target_company uuid, doc jsonb, document_kind text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when private.general_sales_locations(target_company) is not null then
    document_kind in ('invoice','credit') and private.general_sales_location_allowed(target_company,doc->>'location')
  else coalesce(private.field_workspace(target_company)='management',false)
    or (document_kind='invoice' and private.field_workspace(target_company)='other' and private.sales_visit_access(target_company,doc->>'seller',doc->>'location',true))
    or (private.field_workspace(target_company) in ('seller','other') and exists (
      select 1 from public.customers c where c.company_id=target_company
        and (c.internal_id=nullif(doc->>'customerId','') or (
          nullif(doc->>'customerId','') is null and private.followup_name_key(doc->>'customer') in
            (private.followup_name_key(c.fields->>'Name'),private.followup_name_key(c.fields->>'Company Name'))
          and not exists(select 1 from public.customers duplicate where duplicate.company_id=c.company_id
            and duplicate.internal_id<>c.internal_id and private.followup_name_key(doc->>'customer') in
              (private.followup_name_key(duplicate.fields->>'Name'),private.followup_name_key(duplicate.fields->>'Company Name')))))
        and private.customer_quick_financial_access(target_company,c.internal_id)
        and (document_kind='credit' or (document_kind='invoice' and (private.billing_access(target_company)
          or private.receivables_snapshot_scope(target_company) is not null))
          or (document_kind='invoice' and private.field_workspace(target_company)='seller'))
    )) end
$function$;

CREATE OR REPLACE FUNCTION public.read_eva_sales_archive(target_company uuid, first_day date, last_day date)
 RETURNS TABLE(month date, updated_at timestamp with time zone, invoices jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with archive_state as (
    select completed_at from public.eva_transaction_archive_state s
    where s.company_id=target_company
  ), documents as (
    select date_trunc('month',a.transaction_date)::date as month,
      jsonb_agg(a.document || jsonb_build_object('id',a.record_id,'seller',coalesce(a.document->>'seller',''),
        'location',coalesce(a.document->>'location','')) order by a.transaction_date,a.record_id) as invoices
    from public.eva_transaction_archive a
    where a.company_id=target_company and a.kind='invoice' and a.transaction_date between first_day and last_day
      and (a.document->>'amount') is not null and exists(select 1 from archive_state)
      and private.eva_archive_document_access(target_company,a.document,'invoice')
    group by 1
  )
  select distinct on (r.month) r.month,r.updated_at,case when private.general_sales_locations(target_company) is null
    then eva_sync.filter_document_array(target_company,'invoice',r.invoices)
    else (select coalesce(jsonb_agg(private.general_sales_invoice(i)),'[]'::jsonb)
      from jsonb_array_elements(eva_sync.filter_document_array(target_company,'invoice',r.invoices)) i
      where private.general_sales_location_allowed(target_company,i->>'location')) end
  from (
    select d.month,st.completed_at as updated_at,d.invoices from documents d cross join archive_state st
    union all
    select s.month,s.updated_at,s.invoices from public.sales_invoice_months s
    where s.company_id=target_company and s.month between first_day and last_day
      and private.field_workspace(target_company)='management'
      and not exists(select 1 from documents d where d.month=s.month)
  ) r order by r.month,r.updated_at desc

$function$;

CREATE OR REPLACE FUNCTION eva_compact.eva_report_rows(target_company uuid, first_day date, last_day date)
 RETURNS TABLE(day date, invoice jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$

declare management boolean; seller text;
  scoped_locations text[] := private.general_sales_locations(target_company);
begin
  if scoped_locations is not null then
    if cardinality(scoped_locations)=0 then return; end if;
    return query select r.day,private.general_sales_invoice(r.invoice)
    from eva_compact.eva_visible_invoice_rows(target_company,first_day,last_day,true,null) r
    where private.location_key(r.invoice->>'location')=any(scoped_locations);
    return;
  end if;
  management := coalesce(private.company_access(target_company),'') in ('owner','admin');
  if not management and private.eva_sales_seller(target_company) then
    select private.followup_name_key(m.sales_rep) into seller from public.company_members m
    where m.company_id=target_company and m.user_id=auth.uid() and m.active;
    if coalesce(seller,'')='' then raise exception 'No tienes un vendedor asignado.' using errcode='42501'; end if;
  end if;
  return query select r.day,r.invoice from eva_compact.eva_visible_invoice_rows(target_company,first_day,last_day,management,seller) r;
end
$function$;

CREATE OR REPLACE FUNCTION eva_compact.eva_report_page_rows(target_company uuid, first_day date, last_day date, filters jsonb, sort_by text, page_number integer)
 RETURNS TABLE(day date, invoice jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$

begin
  return query
  select r.day,r.invoice from eva_compact.eva_report_rows(target_company,first_day,last_day) r
  where eva_compact.eva_report_filter(r.invoice,filters,target_company)
  order by
    case when sort_by='date-asc' then r.day end,
    case when sort_by='amount-asc' then (r.invoice->>'amount')::numeric end,
    case when sort_by='amount-desc' then (r.invoice->>'amount')::numeric end desc,
    case when right(sort_by,4)='-asc' then r.invoice->>case split_part(sort_by,'-',1)
      when 'customer' then 'customer' when 'number' then 'number' when 'route' then 'route'
      when 'payment' then 'paymentMethod' when 'seller' then 'seller' when 'location' then 'location' end end,
    case when right(sort_by,5)='-desc' then r.invoice->>case split_part(sort_by,'-',1)
      when 'customer' then 'customer' when 'number' then 'number' when 'route' then 'route'
      when 'payment' then 'paymentMethod' when 'seller' then 'seller' when 'location' then 'location' end end desc,
    r.day desc,
    r.invoice->>'number',
    r.invoice->>'id'
  limit 25 offset greatest(0,page_number)::bigint*25;
end
$function$;

CREATE OR REPLACE FUNCTION public.eva_sales_products(c uuid, first_day date, last_day date, filters jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare result jsonb;
begin
  if first_day is null or last_day is null or last_day-first_day not between 0 and 92 then
    raise exception 'Selecciona un período de hasta 93 días para consultar productos.';
  end if;
  if not exists(select from private.eva_employee_permissions(c,auth.uid()) p
    where p.access_level in ('owner','admin') or private.eva_sales_seller(c) or private.general_sales_locations(c) is not null) then
    raise exception 'Sin acceso a Ventas.' using errcode='42501';
  end if;
  with documents as materialized (
    select distinct i.invoice->>'id' id,i.invoice->>'number' document_number,(i.invoice->>'amount')::numeric amount
    from eva_compact.eva_report_rows(c,greatest(first_day,date '2025-01-01'),last_day) i
    where eva_compact.eva_report_filter(i.invoice,filters,c)
  ), matched as materialized (
    select distinct h.doc
    from documents d join eva_compact.sales_details_header h on h.company_id=c and h.doc=
      case when d.id ~ '^[0-9]{1,18}$' then d.id::bigint end
    join eva_compact.dictionary n on (n.company_id,n.id)=(h.company_id,h.document_number)
    where n.value=d.document_number
      and exists(select from eva_compact.sales_details_line l where l.company_id=c and l.doc=h.doc
        group by l.doc having count(l.amount)=count(*) and round(sum(l.amount)*100)=d.amount)
  ), lines as materialized (
    select l.*, coalesce(nullif(n.value,''),'Sin producto identificado') label, u.value unit
    from matched m join eva_compact.sales_details_line l on l.company_id=c and l.doc=m.doc
    left join eva_compact.dictionary n on (n.company_id,n.id)=(l.company_id,l.item_name)
    left join eva_compact.dictionary u on (u.company_id,u.id)=(l.company_id,l.units)
  ), products as (
    select item_id,label,unit,sum(quantity) quantity,sum(amount) amount,
      sum(estimated_cost) cost,sum(estimated_gross_profit) profit,
      round(100*sum(estimated_gross_profit)/nullif(sum(amount) filter(where estimated_gross_profit is not null),0),2) margin,
      count(*) line_count,count(estimated_cost) cost_lines,count(estimated_gross_profit) profit_lines
    from lines group by item_id,label,unit order by sum(amount) desc,label,item_id,unit limit 50
  ), totals as (
    select count(*) line_count,count(estimated_cost) cost_lines,count(estimated_gross_profit) profit_lines,
      sum(estimated_cost) cost,sum(estimated_gross_profit) profit,
      sum(amount) filter(where estimated_gross_profit is not null) comparable_sales
    from lines
  )
  select jsonb_build_object('documents',(select count(*) from documents),'matched',(select count(*) from matched),
    'line_count',line_count,'cost_lines',cost_lines,'profit_lines',profit_lines,'cost',cost,'profit',profit,
    'margin',round(100*profit/nullif(comparable_sales,0),2),
    'products',coalesce((select jsonb_agg(to_jsonb(p) order by p.amount desc,p.label,p.item_id,p.unit) from products p),'[]'))
  into result from totals;

  if coalesce(private.company_access(c),'') not in ('owner','admin') then
    result := (result - array['cost','profit','margin','cost_lines','profit_lines'])
      || jsonb_build_object('products',coalesce((
        select jsonb_agg(row.value - array['cost','profit','margin','cost_lines','profit_lines'] order by row.position)
        from jsonb_array_elements(result->'products') with ordinality row(value,position)
      ),'[]'::jsonb));
  end if;
  return result;

end $function$;

CREATE OR REPLACE FUNCTION public.eva_sales_summary(target_company uuid, first_day date, last_day date, portfolio_from date, portfolio_to date, filters jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  manager boolean := coalesce(private.company_access(target_company),'') in ('owner','admin');
  seller_scope text;
  cached jsonb;
  weighted_filters boolean;
begin
  if private.general_sales_locations(target_company) is not null then
    return eva_compact.eva_sales_summary_detail(target_company,first_day,last_day,portfolio_from,portfolio_to,filters);
  end if;
  if not manager and private.eva_sales_seller(target_company) then
    select private.followup_name_key(m.sales_rep) into seller_scope from public.company_members m
      where m.company_id=target_company and m.user_id=auth.uid() and m.active;
  end if;
  weighted_filters := coalesce(btrim(filters->>'query'),'')='' and filters->>'minimum' is null and filters->>'maximum' is null;
  if (manager or nullif(seller_scope,'') is not null)
    and first_day is not null and last_day is not null and portfolio_from is not null and portfolio_to is not null
    and eva_compact.kpi_archive_free(target_company) then
    -- Directorios y resultados completos empiezan siempre por autorización
    -- efectiva. Una asignación de vendedor jamás puede usar la entrada admin.
    if manager and weighted_filters and (first_day,last_day)=(portfolio_from,portfolio_to)
      and coalesce(filters->>'seller','')='' and coalesce(filters->>'location','')=''
      and coalesce(filters->>'route','')='' and coalesce(filters->>'payment','')=''
      and coalesce(filters->>'customer','')='' then
      select r.payload into cached from eva_compact.kpi_common_result r
      where r.company_id=target_company and r.first_day=$2 and r.last_day=$3
        and r.generation=eva_compact.kpi_generation(target_company,$2,$3)
      limit 1;
      if found then return cached; end if;
    end if;
    if eva_compact.kpi_typed_ready(target_company,greatest(portfolio_from,date '2025-01-01'),portfolio_to)
      and (not weighted_filters or not exists(select from eva_compact.kpi_month_generation g
        where g.company_id=target_company and g.month_start between date_trunc('month',portfolio_from)::date and portfolio_to
          and (g.daily_enabled or g.monthly_enabled)
          and exists(select from eva_compact.kpi_rollup r where (r.company_id,r.month_start)=(g.company_id,g.month_start)))) then
      return eva_compact.kpi_personalized(target_company,first_day,last_day,portfolio_from,portfolio_to,filters,seller_scope);
    end if;
    if weighted_filters then
      return eva_compact.kpi_composed(target_company,first_day,last_day,portfolio_from,portfolio_to,filters,seller_scope);
    end if;
  end if;
  return eva_compact.eva_sales_summary_detail(target_company,first_day,last_day,portfolio_from,portfolio_to,filters);
end
$function$;

CREATE OR REPLACE FUNCTION public.read_eva_seller_sales_archive(target_company uuid, first_day date, last_day date)
 RETURNS TABLE(month date, updated_at timestamp with time zone, invoices jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  WITH workspace AS MATERIALIZED (
    SELECT private.field_workspace(target_company) AS scope
  ),
  archive_state AS MATERIALIZED (
    SELECT s.completed_at
    FROM public.eva_transaction_archive_state s
    WHERE s.company_id = target_company
  ),
  -- Read the requested invoices first; all later permission work is scoped to these rows.
  archive_candidates AS MATERIALIZED (
    SELECT a.company_id, a.transaction_date, a.record_id, a.document
    FROM public.eva_transaction_archive a
    WHERE a.company_id = target_company
      AND a.kind = 'invoice'
      AND a.transaction_date BETWEEN GREATEST(first_day, DATE '2020-01-01') AND last_day
      AND (a.document->>'amount') IS NOT NULL
  ),
  candidate_ids AS MATERIALIZED (
    SELECT DISTINCT NULLIF(ac.document->>'customerId', '') AS internal_id
    FROM archive_candidates ac
    WHERE NULLIF(ac.document->>'customerId', '') IS NOT NULL
  ),
  candidate_names AS MATERIALIZED (
    SELECT DISTINCT private.followup_name_key(ac.document->>'customer') AS name_key
    FROM archive_candidates ac
    WHERE NULLIF(ac.document->>'customerId', '') IS NULL
      AND NULLIF(private.followup_name_key(ac.document->>'customer'), '') IS NOT NULL
  ),
  -- Resolve only aliases actually needed by invoices without customerId.
  customer_aliases AS MATERIALIZED (
    SELECT x.name_key, min(x.internal_id) AS internal_id
    FROM (
      SELECT DISTINCT c.internal_id,
        private.followup_name_key(alias_name.name) AS name_key
      FROM public.customers c
      CROSS JOIN LATERAL (VALUES
        (c.fields->>'Name'),
        (c.fields->>'Company Name')
      ) AS alias_name(name)
      JOIN candidate_names cn
        ON cn.name_key = private.followup_name_key(alias_name.name)
      WHERE c.company_id = target_company
        AND NULLIF(private.followup_name_key(alias_name.name), '') IS NOT NULL
    ) x
    GROUP BY x.name_key
    HAVING count(DISTINCT x.internal_id) = 1
  ),
  relevant_customer_ids AS MATERIALIZED (
    SELECT internal_id FROM candidate_ids
    UNION
    SELECT internal_id FROM customer_aliases
  ),
  -- Permission is checked only for relevant invoice customers, never all 4,627 customers.
  permitted_customers AS MATERIALIZED (
    SELECT c.internal_id, c.fields
    FROM public.customers c
    JOIN relevant_customer_ids r ON r.internal_id = c.internal_id
    CROSS JOIN workspace w
    WHERE c.company_id = target_company
      AND w.scope = 'seller'
      AND private.customer_quick_financial_access(target_company, c.internal_id)
  ),
  archive_rows AS MATERIALIZED (
    SELECT
      date_trunc('month', ac.transaction_date)::date AS month,
      st.completed_at AS updated_at,
      ac.transaction_date AS sort_date,
      ac.record_id AS sort_key,
      0::bigint AS sort_position,
      ac.document || jsonb_build_object(
        'id', ac.record_id,
        'seller', coalesce(ac.document->>'seller', ''),
        'location', coalesce(ac.document->>'location', '')
      ) AS invoice
    FROM archive_candidates ac
    CROSS JOIN archive_state st
    CROSS JOIN workspace w
    LEFT JOIN permitted_customers pc_id
      ON pc_id.internal_id = NULLIF(ac.document->>'customerId', '')
    LEFT JOIN customer_aliases ca
      ON NULLIF(ac.document->>'customerId', '') IS NULL
     AND ca.name_key = private.followup_name_key(ac.document->>'customer')
    LEFT JOIN permitted_customers pc_name
      ON pc_name.internal_id = ca.internal_id
    WHERE (
      w.scope = 'management'
      OR (
        w.scope = 'seller'
        AND (pc_id.internal_id IS NOT NULL OR pc_name.internal_id IS NOT NULL)
      )
      OR (
        w.scope NOT IN ('management', 'seller')
        AND private.eva_archive_document_access(target_company, ac.document, 'invoice')
      )
    )
  ),
  archive_months AS MATERIALIZED (
    SELECT DISTINCT ar.month FROM archive_rows ar
  ),
  -- Preserve the existing management fallback to sales_invoice_months.
  cached_rows AS MATERIALIZED (
    SELECT
      s.month,
      s.updated_at,
      s.month AS sort_date,
      ''::text AS sort_key,
      item.ordinality AS sort_position,
      item.invoice
    FROM public.sales_invoice_months s
    CROSS JOIN workspace w
    CROSS JOIN LATERAL jsonb_array_elements(s.invoices)
      WITH ORDINALITY AS item(invoice, ordinality)
    WHERE w.scope = 'management'
      AND s.company_id = target_company
      AND s.month BETWEEN GREATEST(date_trunc('month', first_day)::date, DATE '2020-01-01')
                      AND date_trunc('month', last_day)::date
      AND NOT EXISTS (
        SELECT 1 FROM archive_months am WHERE am.month = s.month
      )
  ),
  source_rows AS MATERIALIZED (
    SELECT * FROM archive_rows
    UNION ALL
    SELECT * FROM cached_rows
  ),
  enriched AS (
    SELECT
      src.month,
      src.updated_at,
      src.sort_date,
      src.sort_key,
      src.sort_position,
      src.invoice || jsonb_build_object(
        'route', coalesce(
          NULLIF(btrim(delivery.route), ''),
          NULLIF(btrim(src.invoice->>'territory'), ''),
          NULLIF(btrim(coalesce(pc_id.fields, pc_name.fields, catalog_customer.fields)->>'CAD Territory'), '')
        ),
        'paymentMethod', coalesce(
          NULLIF(btrim(src.invoice->>'paymentMethod'), ''),
          NULLIF(btrim(src.invoice->>'payment'), ''),
          NULLIF(btrim(src.invoice->>'payment_type'), ''),
          delivery.payment
        )
      ) AS invoice
    FROM source_rows src
    LEFT JOIN public.customers catalog_customer
      ON catalog_customer.company_id = target_company
     AND catalog_customer.internal_id = NULLIF(src.invoice->>'customerId', '')
    LEFT JOIN permitted_customers pc_id
      ON pc_id.internal_id = NULLIF(src.invoice->>'customerId', '')
    LEFT JOIN customer_aliases ca
      ON NULLIF(src.invoice->>'customerId', '') IS NULL
     AND ca.name_key = private.followup_name_key(src.invoice->>'customer')
    LEFT JOIN permitted_customers pc_name
      ON pc_name.internal_id = ca.internal_id
    LEFT JOIN LATERAL (
      SELECT d.route, d.payment
      FROM public.driver_delivery_results d
      WHERE d.company_id = target_company
        AND upper(btrim(d.invoice)) = upper(btrim(src.invoice->>'number'))
        AND upper(btrim(d.customer)) = upper(btrim(src.invoice->>'customer'))
        AND d.delivery_day >= GREATEST(first_day, DATE '2020-01-01')
      ORDER BY d.updated_at DESC, d.driver_id, d.sheet_id, d.row_key
      LIMIT 1
    ) delivery ON true
  )
  SELECT
    e.month,
    max(e.updated_at) AS updated_at,
    jsonb_agg(case when private.general_sales_locations(target_company) is null then e.invoice else private.general_sales_invoice(e.invoice) end ORDER BY e.sort_date, e.sort_key, e.sort_position) AS invoices
  FROM enriched e WHERE (private.general_sales_locations(target_company) is null or private.general_sales_location_allowed(target_company,e.invoice->>'location')) AND NOT eva_sync.document_excluded(target_company,'invoice',e.invoice->>'id')
  GROUP BY e.month
  ORDER BY e.month;
$function$;

CREATE OR REPLACE FUNCTION public.read_eva_customer_documents(target_company uuid, target_customer text, document_kind text, page_number integer)
 RETURNS TABLE(id text, document jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with permitted as (
    select c.fields from public.customers c where c.company_id=target_company and c.internal_id=target_customer
      and private.field_workspace(target_company) in ('seller','management')
      and private.customer_quick_financial_access(target_company,target_customer)
  ), names as (
    select distinct private.followup_name_key(raw.name) as key from permitted p
    cross join lateral unnest(array[p.fields->>'Name',p.fields->>'Company Name']) raw(name)
    where nullif(private.followup_name_key(raw.name),'') is not null
      and not exists(select 1 from public.customers other where other.company_id=target_company
        and other.internal_id<>target_customer and private.followup_name_key(raw.name) in
        (private.followup_name_key(other.fields->>'Name'),private.followup_name_key(other.fields->>'Company Name')))
  )
  select a.record_id,case when private.general_sales_locations(target_company) is null then a.document else private.general_sales_invoice(a.document) end from public.eva_transaction_archive a
  where a.company_id=target_company and document_kind in ('invoice','credit') and a.kind=document_kind and not eva_sync.document_excluded(target_company,a.kind,a.record_id)
    and exists(select 1 from permitted)
    and (private.general_sales_locations(target_company) is null or private.general_sales_location_allowed(target_company,a.document->>'location'))
    and (a.document->>'customerId'=target_customer or
      (nullif(a.document->>'customerId','') is null and private.followup_name_key(a.document->>'customer') in(select key from names)))
  order by a.transaction_date desc,a.record_id
  limit 26 offset greatest(0,least(page_number,10000))*25
$function$;

CREATE OR REPLACE FUNCTION private.catalog_customer_page(target_company uuid, query_text text, page_number integer, full_access boolean)
 RETURNS TABLE(internal_id text, fields jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  needle text := private.followup_name_key(left(query_text, 120));
  result_offset integer := greatest(0, least(page_number, 10000)) * 25;
begin
  if private.company_access(target_company) is null then
    return;
  end if;

  if needle = '' then
    return query select c.internal_id, c.fields
      from public.customers c
      where c.company_id = target_company
        and (not full_access and private.general_sales_locations(target_company) is null and private.field_workspace(target_company) in ('management','other') or private.can_read_customer(c.company_id, c.location_key, c.sales_rep_key))
      order by c.internal_id limit 26 offset result_offset;
    return;
  end if;

  return query
    with candidates as materialized (
      select c.internal_id, c.fields
      from public.customers c
      where c.company_id = target_company
        and (
          private.catalog_index_text(c.internal_id, c.fields) like '%' || needle || '%'
          or (length(needle) >= 4 and private.catalog_index_text(c.internal_id, c.fields)
            operator(extensions.%>) needle)
        )
        and (not full_access and private.general_sales_locations(target_company) is null and private.field_workspace(target_company) in ('management','other') or private.can_read_customer(c.company_id, c.location_key, c.sales_rep_key))
    ), scored as materialized (
      select c.internal_id, c.fields,
        private.catalog_search_score(needle, c.internal_id, c.fields) as score
      from candidates c
    )
    select c.internal_id, c.fields from scored c
    where c.score >= 0.40
    order by c.score desc, c.internal_id limit 26 offset result_offset;
end
$function$;

do $documents$
declare definition text;
begin
  select original into strict definition from private.eva_general_sales_rollback where signature='private.eva_exact_document_rows(uuid,text,text)';
  definition:=replace(definition,$body$or private.eva_sales_seller(c) then 'sales'$body$,$body$or private.eva_sales_seller(c) or private.general_sales_locations(c) is not null then 'sales'$body$);
  definition:=replace(definition,$body$when 'sales' then p.seller and x.sales_rep_key=p.sales_rep_key and
            (nullif(btrim(d.doc->>'seller'),'') is null or private.location_key(d.doc->>'seller')=p.sales_rep_key)$body$,$body$when 'sales' then case when private.general_sales_locations(c) is not null
            then private.general_sales_location_allowed(c,d.doc->>'location')
            else p.seller and x.sales_rep_key=p.sales_rep_key and
              (nullif(btrim(d.doc->>'seller'),'') is null or private.location_key(d.doc->>'seller')=p.sales_rep_key) end$body$);
  execute definition;
  select original into strict definition from private.eva_general_sales_rollback where signature='public.eva_document_print_detail(uuid,text,text,text,text)';
  definition:=replace(definition,$body$when context='collections' then p.collections$body$,$body$when context='collections' then p.collections
          when private.general_sales_locations(c) is not null then private.general_sales_location_allowed(c,h.warehouse)$body$);
  execute definition;
  select original into strict definition from private.eva_general_sales_rollback where signature='public.eva_customer_document_page(uuid,text,text,date,date,integer,text)';
  definition:=replace(definition,$body$'status',s.value,'currency',cur.value,'source','commercial'),$body$,$body$'status',s.value,'currency',cur.value,'location',loc.value,'source','commercial'),$body$);
  definition:=replace(definition,$body$left join eva_compact.dictionary cur on (cur.company_id,cur.id)=(c,h.currency)$body$,$body$left join eva_compact.dictionary cur on (cur.company_id,cur.id)=(c,h.currency)
    left join eva_compact.dictionary loc on (loc.company_id,loc.id)=(c,h.location)$body$);
  definition:=replace(definition,$body$select s.id,s.doc from source s$body$,$body$select s.id,case when private.general_sales_locations(c) is null then s.doc
    else private.general_sales_invoice(s.doc)||jsonb_build_object('kind',$3,'memo',s.doc->>'memo','source',s.doc->>'source') end from source s$body$);
  definition:=replace(definition,$body$where (first_day is null or s.issued>=first_day)$body$,$body$where (private.general_sales_locations(c) is null or private.general_sales_location_allowed(c,s.doc->>'location'))
    and (first_day is null or s.issued>=first_day)$body$);
  execute definition;
end $documents$;
update private.eva_general_sales_rollback set installed=pg_get_functiondef(signature::regprocedure);
notify pgrst,'reload schema';
commit;
