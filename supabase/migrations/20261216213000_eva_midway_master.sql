begin;
set local lock_timeout='2s';

-- Preserve the applied amount and location of saved lines, including legacy eight-cell rows.
create table private.eva_midway_report_rollback(definition text not null);
alter table private.eva_midway_report_rollback enable row level security;
revoke all on private.eva_midway_report_rollback from public,anon,authenticated,service_role;
do $patch$
declare
 original text:=pg_get_functiondef('private.credit_report_rows(uuid,date)'::regprocedure);
 anchor constant text:=$anchor$case when r.category not in ('GNA','Mix')$anchor$;
begin
 if strpos(original,anchor)=0 or strpos(original,'catalog.price')=0 then
   raise exception 'Unknown credit price projection';
 end if;
 insert into private.eva_midway_report_rollback values(original);
 execute replace(original,anchor,$replacement$case when r.category in ('GNA','Mix')
   and jsonb_array_length(r.cells) in (8,9) and r.cells->>6 is not null
   and r.cells->>-1 is not null and r.row_key ~ '^[0-9a-f-]{36}:' then r.cells
   when r.category not in ('GNA','Mix')$replacement$);
end $patch$;

-- Item identity is independent of the period. Only verified credit lines in pieces are comparable.
create function public.eva_midway_status(c uuid,period_start date,site text)
returns jsonb language plpgsql stable security definer set search_path='' set statement_timeout='6s' as $function$
begin
 if private.can_manage_credit_products(c) is not true then raise exception 'Sin acceso'; end if;
 if period_start is null or extract(day from period_start)<>1 then raise exception 'Invalid month'; end if;
 return (
with master as materialized (
  select upc,code,category,case when fixed_report_price then price end price,ltrim(btrim(upc),'0') barcode from public.credit_midway_products where company_id=c
), items as materialized (
  select item_id,payload->>'item_name' code,ltrim(btrim(payload->>'upc_code'),'0') barcode,
    payload->>'is_inactive' inactive from eva_sync.items where company_id=c
), candidates as (
  select m.upc,i.* from master m join items i on i.barcode=m.barcode and m.barcode<>''
  union
  select m.upc,i.* from master m join items i on i.code=m.code and m.code<>''
), identities as (
  select m.upc,min(m.price) price,case when count(i.item_id)=1 and bool_and(coalesce(i.barcode=m.barcode and m.barcode<>'',false))
    and bool_and((select count(*)=1 from candidates x where x.item_id=i.item_id))
    then min(i.item_id) end item_id,
    min(i.code) ns_code,min(i.inactive) inactive,count(i.item_id) candidates
  from master m left join candidates i using(upc) group by m.upc
), entries as materialized (
  select m.upc,d.credit_date,upper(btrim(d.netsuite_document_number)) document,
    private.location_key(coalesce(case when jsonb_array_length(r->'cells')=9 then nullif(btrim(r#>>'{cells,7}'),'') end,d.details#>>'{shops,0,fields,Customer Location}')) loc,
    d.details#>>'{shops,0,internal_id}' customer,
    case when r#>>'{cells,2}' ~ '^[0-9]+([.][0-9]+)?$' and upper(r#>>'{cells,3}') in ('PIEZAS','PCS','PIECES')
      then (r#>>'{cells,2}')::numeric end qty,
    nullif(btrim(r#>>'{cells,4}'),'') is null or nullif(btrim(r#>>'{cells,5}'),'') is null incomplete
  from public.credit_drafts d
  cross join lateral jsonb_array_elements(case when jsonb_typeof(d.details->'reportLines')='array' then d.details->'reportLines' else '[]'::jsonb end) r
  join master m on m.barcode=ltrim(btrim(r#>>'{cells,0}'),'0') and m.category=r->>'category'
  where d.company_id=c and d.credit_date>=period_start and d.credit_date<period_start+interval '1 month'
), wanted as (
  select upc,document,credit_date,customer,loc,count(*) records,sum(qty) qty,
    count(*) filter(where incomplete or qty is null or loc is null) missing, bool_and(qty is not null) known
  from entries where nullif(btrim(site),'') is null or loc=private.location_key(site)
  group by 1,2,3,4,5
), documents as materialized (
  select w.*,i.item_id,cm.doc from wanted w join identities i using(upc)
  left join lateral (
    select min(h.doc) doc
    from eva_sync.credit_memos n join eva_compact.sales_details_header h
      on h.company_id=c and h.doc=case when n.internal_id ~ '^[0-9]{1,18}$' then n.internal_id::bigint end
    join eva_compact.dictionary k on (k.company_id,k.id)=(c,h.transaction_type) and k.value='Credit Memo'
    where n.company_id=c and upper(btrim(n.payload->>'document_number'))=w.document and w.document<>''
      and n.payload->>'customer_id'=w.customer and h.customer_id::text=w.customer
      and private.eva_customer_history_date(n.payload->>'transaction_date')=w.credit_date
      and private.location_key(n.payload->>'location')=w.loc
      and not exists(select from eva_sync.document_exclusions x where (x.company_id,x.document_type,x.internal_id)=(c,'credit',n.internal_id))
    having count(*)=1
  ) cm on i.item_id is not null
), comparison as (
  select d.*,ns.pieces from documents d left join lateral (
    select sum(abs(l.quantity)) pieces from eva_compact.current_sales_detail_lines l
    left join eva_compact.dictionary u on (u.company_id,u.id)=(c,l.units)
    where (l.company_id,l.doc,l.item_id)=(c,d.doc,case when d.item_id ~ '^[0-9]{1,18}$' then d.item_id::bigint end)
    having bool_and(coalesce(u.value='Pieces',false)) and count(l.quantity)=count(*)
  ) ns on true
), totals as (
  select upc,sum(records) records,sum(qty) qty,sum(missing) missing,
    count(*) filter(where pieces is null or not known) pending,
    count(*) filter(where known and pieces<>qty) differences, sum(pieces) pieces
  from comparison group by upc
)
select coalesce(jsonb_agg(to_jsonb(i)||coalesce(to_jsonb(t),'{}'::jsonb) order by i.upc),'[]'::jsonb)
from identities i left join totals t using(upc)
 );
end $function$;
revoke all on function public.eva_midway_status(uuid,date,text) from public,anon,authenticated,service_role;
grant execute on function public.eva_midway_status(uuid,date,text) to authenticated;
notify pgrst,'reload schema';
commit;
