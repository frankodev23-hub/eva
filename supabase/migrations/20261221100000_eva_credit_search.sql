begin;
set local lock_timeout='1500ms';
create table private.eva_90_prior as
 select p.oid,pg_get_functiondef(p.oid) definition from pg_proc p
 where (pronamespace in ('public'::regnamespace,'eva_demo_reads'::regnamespace) and proname in ('credit_customer_choices','eva_ops_search','eva_document_print_detail'))
 or (pronamespace='public'::regnamespace and proname in ('eva_demo_read','eva_save_company_document_profile'));
alter table private.eva_90_prior enable row level security;
revoke all on private.eva_90_prior from public,anon,authenticated,service_role;
-- Reuse the installed address projection and the existing catalog GIN index.
create function private.credit_key(k text,f jsonb) returns text language sql immutable set search_path='' as $$
 select lower(k||' '||coalesce(f->>'Name','')||' '||coalesce(f->>'Company Name','')||' '||
 regexp_replace(coalesce(f->>'Phone',''),'[^0-9]','','g'))
$$;
revoke all on function private.credit_key(text,jsonb) from public;
create index customers_credit_key on public.customers using gin(private.credit_key(internal_id,fields) extensions.gin_trgm_ops);
do $migration$
declare
  ns text;
  actor text;
  helpers text;
  original text;
  projection text;
  impl text;
  dispatcher text;
begin
  foreach ns in array array['public','eva_demo_reads'] loop
    actor := case when ns='public' then '' else 'demo_read_subject, ' end;
    helpers := case when ns='public' then 'private' else ns end;
    select replace(prosrc,chr(13),'') into strict original from pg_proc
      where pronamespace=ns::regnamespace and proname='credit_customer_choices';
    projection := split_part(original,'from public.customers c',1);
    if projection=original or position('Shipping Address' in projection)=0 then raise exception 'Unexpected address projection'; end if;
    impl := format($body$
      with input as materialized (
        select lower(btrim(regexp_replace(term,'[%%_]','','g'))) q,regexp_replace(term,'[^0-9]','','g') digits
        where char_length(btrim(term)) between 2 and 100 and %1$s.can_manage_credit_products(%2$starget_company)
      ), scope as materialized (
        select s.* from %1$s.eva_client_scope(%2$starget_company) s
      ), hits as materialized (
        select x.internal_id,x.fields,i.q,i.digits
        from input i cross join scope s join public.customers x on x.company_id=target_company
          and (not s.portfolio or (s.rep=x.sales_rep_key and x.location_key=any(s.locations)))
        where i.q<>'' and (private.credit_key(x.internal_id,x.fields) like '%%'||i.q||'%%'
          or (length(i.q)>=4 and private.credit_key(x.internal_id,x.fields) operator(extensions.%%>) i.q)
          or (length(i.digits)>=3 and term !~ '[[:alpha:]]' and private.credit_key(x.internal_id,x.fields) like '%%'||i.digits||'%%'))
      ), ranked as (
        select h.*,case when h.internal_id=btrim(term) then 3
          when strpos(h.internal_id,q)>0 or (length(digits)>=2 and term !~ '[[:alpha:]]'
            and strpos(regexp_replace(h.fields->>'Phone','[^0-9]','','g'),digits)>0) then 2
          when strpos(lower(h.fields->>'Name'),q)>0 or strpos(lower(h.fields->>'Company Name'),q)>0 then 1
          when length(q)>=4 and q ~ '[[:alpha:]]' then greatest(
            extensions.word_similarity(q,lower(h.fields->>'Name')),
            extensions.word_similarity(q,lower(h.fields->>'Company Name'))) else 0 end score
        from hits h
      )
      %3$s from ranked c where c.score>=0.55
      order by c.score desc,c.fields->>'Name',c.internal_id limit 26 offset greatest(0,least(10000,page_number))*25
    $body$,helpers,actor,projection);
    execute format('create function %I.credit_customer_choices(%starget_company uuid,term text,page_number integer)
      returns table(internal_id text,fields jsonb) language sql stable security definer set search_path='''' as %L',
      ns,case when actor='' then '' else 'demo_read_subject uuid,' end,impl);
    execute format('revoke all on function %I.credit_customer_choices(%suuid,text,integer) from public,anon,authenticated',
      ns,case when actor='' then '' else 'uuid,' end);
    execute format('create or replace function %I.credit_customer_choices(%starget_company uuid,term text)
      returns table(internal_id text,fields jsonb) language sql stable security definer set search_path='''' as %L',
      ns,case when actor='' then '' else 'demo_read_subject uuid,' end,
      'select * from '||ns||'.credit_customer_choices('||actor||'target_company,term,0)');
  end loop;
  select pg_get_functiondef(oid) into strict dispatcher from pg_proc where pronamespace='public'::regnamespace and proname='eva_demo_read';
  original := 'eva_demo_reads.credit_customer_choices(v.source_member,cid,(args->>''term'')::text)';
  if position(original in dispatcher)=0 then raise exception 'Unexpected demo dispatch'; end if;
  execute replace(dispatcher,original,'eva_demo_reads.credit_customer_choices(v.source_member,cid,args->>''term'',coalesce((args->>''page_number'')::int,0))');
end $migration$;
grant execute on function public.credit_customer_choices(uuid,text,integer) to authenticated;

create function public.eva_credit_items(target_company uuid, customer_ids text[], term text, codes text[])
returns table(item jsonb) language sql stable security definer set search_path='' as $body$
with scope as materialized (
 select * from private.eva_client_scope(target_company)
 where private.can_manage_credit_products(target_company) and length(term)<=100
   and cardinality(customer_ids) between 0 and 100 and cardinality(codes)<=100
), customers as materialized (
 select c.internal_id,case when c.internal_id ~ '^[0-9]{1,18}$' then c.internal_id::bigint end k
 from scope s join public.customers c on c.company_id=target_company
 where c.internal_id=any(customer_ids) and (not s.portfolio or (s.rep=c.sales_rep_key and c.location_key=any(s.locations)))
), exact_item as materialized (
 select i.payload->>'item_name' code from eva_sync.items i
 where i.company_id=target_company and i.item_id=term
 and exists(select from scope) limit 1
), catalog as materialized (
 select p.code,p.upc_code,p.display_name,p.sale_unit,p.base_price,p.product_type,p.last_modified
 from public.credit_products p
 where p.company_id=target_company and p.code is not null and exists(select from scope)
 and (case when cardinality(codes)>0 then p.code=any(codes)
 else length(term)>=2 and (strpos(lower(p.display_name),lower(term))>0 or strpos(lower(p.code),lower(term))>0
   or strpos(p.upc_code,term)>0 or p.code in (select code from exact_item)
   or (length(term)>=4 and term ~ '[[:alpha:]]' and extensions.word_similarity(lower(term),lower(p.display_name))>=0.55)) end)
 order by coalesce(p.code=upper(term) or p.upc_code=term or p.upc_code='0'||term,false) desc,p.code in (select code from exact_item) desc,
   strpos(lower(p.display_name),lower(term))>0 desc,p.code
 limit case when cardinality(codes)>0 then 100 else 30 end
), invoices as materialized (
 select h.doc,n.value invoice,dt.value issued,c.internal_id
 from customers c cross join lateral (select * from eva_compact.sales_details_header where company_id=target_company and customer_id=c.k offset 0) h
 join eva_compact.dictionary n on (n.company_id,n.id)=(h.company_id,h.document_number)
 left join eva_compact.dictionary dt on (dt.company_id,dt.id)=(h.company_id,h.transaction_date)
 where n.value like 'INV%' and not eva_sync.document_excluded(target_company,'invoice',h.doc::text)
), evidence as materialized (
 select k.value code,i.internal_id customer_id,i.invoice,private.eva_customer_history_date(i.issued) sale_date,l.unit_price,p.display_name description
 from invoices i cross join lateral (select item_name,quantity,amount,unit_price from eva_compact.sales_details_line where company_id=target_company and doc=i.doc offset 0) l
 cross join lateral (select value from eva_compact.dictionary where company_id=target_company and id=l.item_name offset 0) k
 join catalog p on p.code=k.value
 where l.quantity>0 and l.amount>=0
 union all
 select s.code,s.customer_id,s.invoice,s.sale_date,s.unit_price,s.description from public.eva_product_sales s
 join customers c on c.internal_id=s.customer_id join catalog p on p.code=s.code
 where s.company_id=target_company and s.invoice like 'INV%' and coalesce(s.quantity,1)>0 and coalesce(s.total,0)>=0
 and not exists(select from invoices i where i.invoice=s.invoice)
), minimum as (
 select distinct on (code,description) * from evidence where unit_price>=0
 order by code,description,unit_price,invoice
), latest as (
 select distinct on (code) * from evidence order by code,sale_date desc nulls last,invoice desc,unit_price
)
select to_jsonb(p)||jsonb_build_object('sales',(select jsonb_agg(to_jsonb(m)) from minimum m where m.code=p.code),'purchase',to_jsonb(e),'verified',
 (select count(k) from customers)=cardinality(customer_ids) and exists(select from invoices))
from catalog p left join latest e using(code)
$body$;
revoke all on function public.eva_credit_items(uuid,text[],text,text[]) from public,anon;
grant execute on function public.eva_credit_items(uuid,text[],text,text[]) to authenticated;
do $copy$
declare src text;
begin
 src:=pg_get_functiondef('public.eva_credit_items(uuid,text[],text,text[])'::regprocedure);
 src:=replace(src,'public.eva_credit_items(','eva_demo_reads.eva_credit_items(demo_read_subject uuid, ');
 src:=replace(src,'private.eva_client_scope(','eva_demo_reads.eva_client_scope(demo_read_subject,');
 execute replace(src,'private.can_manage_credit_products(','eva_demo_reads.can_manage_credit_products(demo_read_subject,');
 revoke all on function eva_demo_reads.eva_credit_items(uuid,uuid,text[],text,text[]) from public,anon,authenticated;
 select pg_get_functiondef(oid) into strict src from pg_proc where proname='eva_demo_read' and pronamespace='public'::regnamespace;
 execute replace(src,'when op=''credit_customer_choices''', $dispatch$when op='eva_credit_items' and profile='admin' then
 select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.eva_credit_items(v.source_member,cid,
 array(select jsonb_array_elements_text(args->'customer_ids')),args->>'term',array(select jsonb_array_elements_text(args->'codes'))) x;
 when op='credit_customer_choices'$dispatch$);
end $copy$;
create index eva_credit_po_partial on eva_sync.credit_memos using gin
  (regexp_replace(payload->>'po_check','[[:space:]]','','g') extensions.gin_trgm_ops);
do $po$
declare
  src text;
  before_text text := $old$private.eva_sync_document(k.kind,i.internal_id,i.payload),true
    from keys k join eva_sync.credit_memos i on k.kind='credit' and i.company_id=c
      and (i.internal_id=k.bare_key or private.eva_document_number(i.payload->>'document_number') like '%'||k.bare_key||'%')$old$;
  after_text text := $new$private.eva_sync_document(k.kind,i.internal_id,i.payload) || jsonb_build_object('poNumber',i.payload->>'po_check'),true
    from keys k join eva_sync.credit_memos i on k.kind='credit' and i.company_id=c
      and (i.internal_id=k.bare_key or private.eva_document_number(i.payload->>'document_number') like '%'||k.bare_key||'%'
        or (exact_reference ~ '^[0-9]+$' and regexp_replace(i.payload->>'po_check','[[:space:]]','','g') like '%'||k.bare_key||'%'))$new$;
begin
  for src in select replace(pg_get_functiondef(oid),chr(13),'') from pg_proc
    where proname='eva_ops_search' and pronamespace in ('public'::regnamespace,'eva_demo_reads'::regnamespace)
  loop
    if position(before_text in src)=0 or position('''number'',a.doc->>''number''' in src)=0 then raise exception 'Unexpected search definition'; end if;
    src := replace(src,before_text,after_text);
    src := replace(src,'''number'',a.doc->>''number''','''poNumber'',a.doc->>''poNumber'',''number'',a.doc->>''number''');
    execute replace(src,'order by (private.eva_document_number(a.doc',
      $order$order by coalesce(regexp_replace(a.doc->>'poNumber','[[:space:]]','','g')=exact_reference,false) desc, (private.eva_document_number(a.doc$order$);
  end loop;
end $po$;
do $print$
declare src text;
begin
 for src in select pg_get_functiondef(oid) from pg_proc where proname='eva_document_print_detail'
 and pronamespace in ('public'::regnamespace,'eva_demo_reads'::regnamespace) loop
   if position('''catalogName'',nullif(item.payload' in src)=0 then raise exception 'Unexpected document shape'; end if;
   execute replace(src,'''catalogName'',nullif(item.payload',
    $fields$'upc',nullif(item.payload->>'upc_code',''),
      'suggested',case when item.payload->>'suggested_retail_price' ~ '^[0-9]+([.][0-9]+)?$'
       then (item.payload->>'suggested_retail_price')::numeric end,
      'catalogName',nullif(item.payload$fields$);
 end loop;
end $print$;
do $settings$
declare src text;
begin
 src:=pg_get_functiondef('public.eva_save_company_document_profile(uuid,jsonb,text,timestamptz)'::regprocedure);
 if position('''additional'',''footer''' in src)=0 then raise exception 'Unsupported company settings'; end if;
 src:=replace(src,'''additional'',''footer''','''additional'',''footer'',''invoiceTerms'',''creditTerms'',''billingInfo'',''locations'',''printLogo''');
 execute replace(src,'item.key=''additional''','item.key in (''additional'',''invoiceTerms'',''creditTerms'',''locations'')');
end $settings$;
create table if not exists private.eva_credit_price_audit (
 event_id bigint generated always as identity primary key,
 recorded_at timestamptz not null default clock_timestamp(),
 actor uuid not null, company_id uuid not null,draft uuid not null,
 customer_ids jsonb not null, item_code text not null, ph boolean not null,
 purchase_state text not null,base_price text,manual_rate text,reason text
);
alter table private.eva_credit_price_audit enable row level security;
revoke all on private.eva_credit_price_audit from public,anon,authenticated,service_role;
create function private.eva_audit_credit_prices() returns trigger language plpgsql security definer set search_path='' as $audit$
begin
 if auth.uid() is null or jsonb_typeof(new.details->'entries') is distinct from 'array' then return new; end if;
 if tg_op='UPDATE' and old.details is not distinct from new.details then return new; end if;
 insert into private.eva_credit_price_audit(actor,company_id,draft,customer_ids,item_code,ph,purchase_state,base_price,manual_rate,reason)
 select auth.uid(),new.company_id,new.id,jsonb_path_query_array(new.details,'$.shops[*].internal_id'),p.code,
 upper(ltrim(coalesce(p.display_name,''))) like 'PH%',
 case when jsonb_typeof(new.details->'history'->p.code->'sales')='array' then
  case when jsonb_array_length(new.details->'history'->p.code->'sales')>0 then 'purchased'
   when new.details->'products'->p.code->>'verified'='true' then 'not_found' else 'unverified' end
 else 'unverified' end,p.base_price::text,coalesce(line#>>'{previewEdits,rate}',nullif(line->>'unitRate',''),nullif(line->>'manual','')),line->>'reason'
 from jsonb_array_elements(new.details->'entries') line
 join public.credit_products p on p.company_id=new.company_id and p.code=upper(btrim(line->>'code'));
 return new;
end $audit$;
revoke all on function private.eva_audit_credit_prices() from public,anon,authenticated;
create trigger eva_credit_audit after insert or update of details on public.credit_drafts
 for each row execute function private.eva_audit_credit_prices();
notify pgrst,'reload schema';
commit;
