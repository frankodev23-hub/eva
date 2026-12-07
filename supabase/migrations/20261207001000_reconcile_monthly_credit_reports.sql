begin;

-- Keep EVA's historical rows available as sources of metadata and as fallback
-- for credits whose details have not reached the NetSuite import yet.
alter function private.credit_report_rows(uuid,date) rename to credit_report_rows_before_detail_merge;

create function private.eva_credit_report_number(value text)
returns numeric language sql immutable set search_path='' as $$
  select case when normalized ~ '^[+-]?[0-9]{1,18}(\.[0-9]{1,12})?$' then normalized::numeric end
  from (select regexp_replace(regexp_replace(btrim(value),'^\((.*)\)$','-\1'),'[$,[:space:]]','','g') as normalized) n
$$;
revoke all on function private.eva_credit_report_number(text) from public,anon,authenticated;

create function private.credit_report_rows(target_company uuid,target_month date)
returns table(row_key text,category text,cells jsonb)
language sql stable security definer set search_path='' as $$
  with eva as materialized (
    select r.*, e.row_key is not null as edited,
      case when e.row_key is not null then e.expiry
        when r.category='PH' then r.cells->>8 else r.cells->>5 end as expiry,
      case when e.row_key is not null then e.lot else r.cells->>4 end as lot,
      upper(btrim(case when r.category='PH' then r.cells->>2 else d.netsuite_document_number end)) as cm,
      case when r.category='PH' then r.cells->>1 else d.credit_date::text end as credit_day,
      private.followup_name_key(case when r.category='PH' then r.cells->>7 else r.cells->>1 end) as product,
      abs(private.eva_credit_report_number(case when r.category='PH' then r.cells->>6 else r.cells->>2 end)) as quantity
    from private.credit_report_rows_before_detail_merge(target_company,target_month) r
    left join public.credit_drafts d on d.company_id=target_company and d.id::text=split_part(r.row_key,':',1)
      and d.credit_date>=target_month and d.credit_date<target_month+interval '1 month'
    left join public.credit_report_edits e on e.company_id=target_company and e.report_month=target_month and e.row_key=r.row_key
  ), midway as materialized (
    select m.*, private.followup_name_key(m.description) as product
    from public.credit_midway_products m where m.company_id=target_company
  ), details as materialized (
    select 'general-'||g.row_key as row_key,g.credit_date,upper(btrim(g.document_number)) as cm,
      g.fields,g.location,coalesce(nullif(btrim(g.fields->>'description'),''),g.fields->>'item') as description,
      private.followup_name_key(coalesce(nullif(btrim(g.fields->>'description'),''),g.fields->>'item')) as product,
      private.eva_credit_report_number(g.fields->>'quantity') as quantity,
      private.eva_credit_report_number(g.fields->>'unit_price') as unit_price,
      private.eva_credit_report_number(g.fields->>'total') as total
    from public.eva_general_credit_lines g where g.company_id=target_company
      and g.credit_date>=target_month and g.credit_date<target_month+interval '1 month'
      and private.followup_name_key(g.fields->>'transaction_type') in ('credit memo','nota de credito')
  ), archive as materialized (
    select a.transaction_date,upper(btrim(a.document->>'number')) as cm,
      min(nullif(btrim(a.document->>'seller'),'')) as seller
    from public.eva_transaction_archive a where a.company_id=target_company and a.kind='credit'
      and a.transaction_date>=target_month and a.transaction_date<target_month+interval '1 month'
    group by 1,2 having count(distinct nullif(btrim(a.document->>'seller'),''))<=1
  ), classified as materialized (
    select n.*, coalesce(
      case when upper(btrim(n.fields->>'item_vendor'))='PHARM2' or n.description ~* '^PH([[:space:]]|$)' then 'PH' end,
      m.category, local.category
    ) as category, m.upc, a.seller
    from details n
    left join archive a on a.cm=n.cm and a.transaction_date=n.credit_date
    left join lateral (
      select min(m.category) as category,min(m.upc) as upc from midway m
      where (m.product<>'' and m.product=regexp_replace(n.product,' producto en promocion$',''))
        or (m.code<>'' and upper(m.code)=upper(btrim(n.fields->>'item')))
      having count(distinct m.upc)=1
    ) m on true
    left join lateral (
      select min(e.category) as category from eva e
      where e.cm=n.cm and e.credit_day=n.credit_date::text and e.product<>'' and e.product=n.product
        and e.category in ('PH','Mix','GNA')
      having count(distinct e.category)=1
    ) local on true
  ), candidates as (
    select n.row_key as ns_key,e.row_key as eva_key,e.expiry,e.lot,e.cells,
      count(*) over(partition by n.row_key) as eva_count,
      count(*) over(partition by e.row_key) as ns_count
    from classified n join eva e on e.category=n.category and e.cm=n.cm
      and e.credit_day=n.credit_date::text and e.product<>'' and e.product=n.product
      and e.quantity=abs(n.quantity)
    where e.row_key not like 'general-%'
  ), matched as materialized (
    select * from candidates where eva_count=1 and ns_count=1
  )
  select n.row_key,n.category,
    case when n.category='PH' then jsonb_build_array(
      coalesce(nullif(btrim(n.fields->>'seller'),''),n.seller,m.cells->>0),
      n.credit_date,n.cm,coalesce(nullif(btrim(n.fields->>'customer'),''),m.cells->>3),
      coalesce(nullif(btrim(n.location),''),m.cells->>4),coalesce(nullif(btrim(n.fields->>'item'),''),m.cells->>5),
      coalesce(to_jsonb(n.quantity),nullif(to_jsonb(n.fields->>'quantity'),'""'::jsonb),m.cells->6),
      n.description,coalesce(direct.expiry,m.expiry,old.expiry),
      coalesce(to_jsonb(n.unit_price),nullif(to_jsonb(n.fields->>'unit_price'),'""'::jsonb),m.cells->9),
      coalesce(to_jsonb(n.total),nullif(to_jsonb(n.fields->>'total'),'""'::jsonb),m.cells->10)
    ) else jsonb_build_array(
      coalesce(n.upc,m.cells->>0),n.description,abs(n.quantity),'PIEZAS',
      coalesce(direct.lot,m.lot,old.lot),coalesce(direct.expiry,m.expiry,old.expiry),
      abs(n.unit_price),abs(n.total)
    ) end
  from classified n
  left join matched m on m.ns_key=n.row_key
  left join eva old on old.row_key=n.row_key and old.category=n.category
  left join public.credit_report_edits direct
    on direct.company_id=target_company and direct.report_month=target_month and direct.row_key=n.row_key
  where n.category is not null
  union all
  select e.row_key,e.category,e.cells from eva e
  where not exists(select from matched m where m.eva_key=e.row_key)
    and not exists(select from classified n where n.row_key=e.row_key and n.category is not null)
$$;
revoke all on function private.credit_report_rows(uuid,date) from public,anon,authenticated;

-- Metadata from a different credit or batch must never be copied merely
-- because it has the same product description.
create or replace function public.credit_month_report(target_company uuid,target_month date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not private.can_manage_credit_products(target_company) then
    raise exception 'Sin acceso a Créditos y Retornos.';
  end if;
  return jsonb_build_object(
    'credits',(select count(*) from public.credit_drafts d where d.company_id=target_company
      and d.credit_date>=target_month and d.credit_date<target_month+interval '1 month'),
    'rows',(select coalesce(jsonb_agg(jsonb_build_object('key',r.row_key,'category',r.category,'netsuite',
      case when n.row_key is not null then n.fields || jsonb_build_object(
        'credit_date',n.credit_date,'document_number',n.document_number,'location',n.location) end,
      'cells',
      case when e.row_key is null then r.cells
        when r.category='PH' then jsonb_set(r.cells,'{8}',to_jsonb(e.expiry))
        else jsonb_set(jsonb_set(r.cells,'{4}',to_jsonb(e.lot)),'{5}',to_jsonb(e.expiry)) end)
      order by r.category,r.row_key),'[]'::jsonb)
      from private.credit_report_rows(target_company,target_month) r
      left join public.credit_report_edits e
        on e.company_id=target_company and e.report_month=target_month and e.row_key=r.row_key
      left join public.eva_general_credit_lines n on n.company_id=target_company
        and r.row_key like 'general-%' and n.row_key=substr(r.row_key,9)
        and n.credit_date>=target_month and n.credit_date<target_month+interval '1 month'
      where r.category in ('PH','Mix','GNA')));
end
$$;

commit;
