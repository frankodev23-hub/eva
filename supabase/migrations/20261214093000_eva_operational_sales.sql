begin;
set local lock_timeout='2s';

create table private.eva_operational_sales_rollback (name text primary key, definition text not null);
revoke all on private.eva_operational_sales_rollback from public,anon,authenticated,service_role;

create function private.eva_sales_seller(c uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select from public.company_members m join public.company_roles r on r.company_id=m.company_id
    and (r.id=m.role_id or r.id=any(m.additional_role_ids))
    where (m.company_id,m.user_id)=(c,auth.uid()) and m.active and private.role_assignment(r.name)='sales')
$$;

create function private.eva_sales_locations(c uuid)
returns text[] language sql stable security definer set search_path='' as $$
  select coalesce((select p.locations from private.eva_employee_permissions(c,auth.uid()) p where private.eva_sales_seller(c)),'{}')
$$;
revoke all on function private.eva_sales_seller(uuid),private.eva_sales_locations(uuid) from public,anon,authenticated,service_role;

-- Apply the same scope to the detail and both optimized summary paths.
do $$
declare patch record; ddl text;
begin
  for patch in select * from (values
    ('eva_compact.eva_report_rows(uuid,date,date)',
      'private.field_workspace(target_company)=''seller''','private.eva_sales_seller(target_company)'),
    ('eva_compact.eva_report_page_rows(uuid,date,date,jsonb,text,integer)',
      'private.field_workspace(target_company)=''seller''','private.eva_sales_seller(target_company)'),
    ('public.eva_sales_summary(uuid,date,date,date,date,jsonb)',
      'private.field_workspace(target_company)=''seller''','private.eva_sales_seller(target_company)'),
    ('eva_compact.eva_visible_invoice_rows(uuid,date,date,boolean,text)',
      'select a.d,a.i from archive a where not exists',
      'select a.d,a.i from archive a where ($4 or ($5 is not null and private.location_key(a.i->>''location'')=any((select private.eva_sales_locations(target_company))::text[]))) and not exists'),
    ('eva_compact.eva_visible_invoice_rows(uuid,date,date,boolean,text)',
      'where ($4 or $5 is not null) and r.company_id=target_company',
      'where ($4 or ($5 is not null and private.location_key(r.invoice->>''location'')=any((select private.eva_sales_locations(target_company))::text[]))) and r.company_id=target_company'),
    ('eva_compact.kpi_personalized(uuid,date,date,date,date,jsonb,text)',
      '(seller_scope is null or r.seller_key=seller_scope)',
      '(seller_scope is null or (r.seller_key=seller_scope and private.location_key(r.location)=any((select private.eva_sales_locations(target_company))::text[])))'),
    ('eva_compact.kpi_cells(uuid,date,date,date,date,text)',
      '(seller_scope is null or r.seller_key=seller_scope)',
      '(seller_scope is null or (r.seller_key=seller_scope and private.location_key(r.location_name)=any((select private.eva_sales_locations(company))::text[])))'),
    ('eva_compact.kpi_cells(uuid,date,date,date,date,text)',
      '(seller_scope is null or private.followup_name_key(r.invoice->>''seller'')=seller_scope)',
      '(seller_scope is null or (private.followup_name_key(r.invoice->>''seller'')=seller_scope and private.location_key(r.invoice->>''location'')=any((select private.eva_sales_locations(company))::text[])))')
  ) p(signature,old_text,new_text) loop
    ddl:=pg_get_functiondef(patch.signature::regprocedure);
    insert into private.eva_operational_sales_rollback values(patch.signature,ddl) on conflict do nothing;
    if strpos(ddl,patch.old_text)=0 then raise exception 'Definición comercial inesperada: %',patch.signature; end if;
    execute replace(ddl,patch.old_text,patch.new_text);
  end loop;
end $$;

create function public.eva_sales_products(c uuid, first_day date, last_day date, filters jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if first_day is null or last_day is null or last_day-first_day not between 0 and 92 then
    raise exception 'Selecciona un período de hasta 93 días para consultar productos.';
  end if;
  if not exists(select from private.eva_employee_permissions(c,auth.uid()) p
    where p.access_level in ('owner','admin') or private.eva_sales_seller(c)) then
    raise exception 'Sin acceso a Ventas.' using errcode='42501';
  end if;
  with documents as materialized (
    select distinct i.invoice->>'id' id,i.invoice->>'number' document_number,(i.invoice->>'amount')::numeric amount
    from eva_compact.eva_report_rows(c,greatest(first_day,date '2025-01-01'),last_day) i
    where eva_compact.eva_report_filter(i.invoice,filters)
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
  return result;
end $$;
revoke all on function public.eva_sales_products(uuid,date,date,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.eva_sales_products(uuid,date,date,jsonb) to authenticated;
commit;
