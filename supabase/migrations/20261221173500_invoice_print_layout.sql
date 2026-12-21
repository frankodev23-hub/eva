begin;
set local lock_timeout='2s';
-- Supplemental print evidence is private and valid only for the matching source revision.
create table private.eva_invoice_print_evidence (
 company_id uuid not null, doc bigint not null, document_number text not null,
 source_revision text not null, source_note text not null,
 subtotal_cents bigint, tax_cents bigint, discount_cents bigint,
 sequence_by_line jsonb check(jsonb_typeof(sequence_by_line)='object'),
 primary key(company_id,doc,source_revision)
);
alter table private.eva_invoice_print_evidence enable row level security;
revoke all on private.eva_invoice_print_evidence from public,anon,authenticated,service_role;

create function private.eva_invoice_print_layout(cid uuid,p jsonb)
returns jsonb language plpgsql stable set search_path='' as $fn$
declare
 d jsonb:=p->'document'; id_text text:=d->>'id'; doc_id bigint;
 evidence private.eva_invoice_print_evidence%rowtype;
 sorted jsonb; summed numeric; complete boolean;
begin
 if d->>'kind' is distinct from 'invoice' or id_text !~ '^[0-9]{1,18}$' then return p; end if;
 doc_id:=id_text::bigint;
 select e.* into evidence from private.eva_invoice_print_evidence e
 join eva_sync.invoices i on i.company_id=e.company_id and i.internal_id=id_text
  and i.payload->>'document_number'=e.document_number and i.payload->>'last_modified_at'=e.source_revision
  and i.payload->>'customer_id'=d->>'customerId'
 where e.company_id=cid and e.doc=doc_id and e.document_number=d->>'number';

 -- The existing reader associates quantities in line_unique_key order. Move complete
 -- objects only after that association. A unique key is never a transaction position.
 with keys as (
  select l.line,row_number() over(order by l.line) pos, o.fields->>'line_sequence_number' seq
  from eva_compact.sales_details_line l
  left join eva_compact.sales_details_override o using(company_id,doc,line)
  where l.company_id=cid and l.doc=doc_id
 ), ranked as (
  select case when a.entry->>'shipped' is null and evidence.sequence_by_line->(k.line::text)->>'shipped' is not null
     then a.entry || jsonb_build_object('shipped',evidence.sequence_by_line->(k.line::text)->'shipped')
     else a.entry end entry, case when x.seq ~ '^[0-9]{1,12}$' then x.seq::bigint end seq
  from jsonb_array_elements(p->'lines') with ordinality a(entry,pos)
  left join keys k on k.pos=a.pos
  cross join lateral (select case when evidence.sequence_by_line is not null
    then evidence.sequence_by_line->(k.line::text)->>'sequence' else k.seq end seq) x
 )
 select case when count(*)=count(distinct seq) and count(*)=(select count(*) from keys)
    then jsonb_agg(entry order by seq) end,
    sum((entry->>'amount')::numeric)*100,count(*)=count(entry->>'amount')
 into sorted,summed,complete from ranked;
 if sorted is not null then p:=jsonb_set(p,'{lines}',sorted); end if;
 return jsonb_set(p,'{print}',coalesce(p->'print','{}')||jsonb_strip_nulls(jsonb_build_object(
   'subtotal',coalesce(p#>>'{print,subtotal}',evidence.subtotal_cents::text,
     case when complete and summed=(d->>'amount')::numeric then summed::text end)::numeric,
   'tax',coalesce(p#>>'{print,tax}',evidence.tax_cents::text)::numeric,
   'discount',coalesce(p#>>'{print,discount}',evidence.discount_cents::text)::numeric)));
end $fn$;
revoke all on function private.eva_invoice_print_layout(uuid,jsonb) from public,anon,authenticated,service_role;
do $patch$
declare src text; n int:=0;
begin
 for src in select pg_get_functiondef(oid) from pg_proc
 where pronamespace in ('public'::regnamespace,'eva_demo_reads'::regnamespace)
 and proname='eva_document_print_with_profile' loop
  if position('then private.eva_print_enrich(c,payload) ||' in src)=0 then raise exception 'Unexpected print contract'; end if;
  execute replace(src,'then private.eva_print_enrich(c,payload) ||',
   'then private.eva_invoice_print_layout(c,private.eva_print_enrich(c,payload)) ||');
  n:=n+1;
 end loop;
 if n<>2 then raise exception 'Missing reader'; end if;
end $patch$;
commit;
