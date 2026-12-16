begin;

-- Keep the existing authorization and source precedence. Insert filters before
-- the existing page boundary without changing the legacy document RPC.
do $filters$
declare
  original text := pg_get_functiondef('public.eva_customer_document_page(uuid,text,text,date,date,integer,text)'::regprocedure);
  signature constant text := 'public.eva_customer_document_page(c uuid, k text, kind text, first_day date, last_day date, page integer, filter text)';
  ordering constant text := '  order by s.issued desc nulls last,s.id';
begin
  if strpos(original,signature)=0 or strpos(original,ordering)=0 then
    raise exception 'Expected authorized document page definition was not found';
  end if;
  execute replace(replace(original,signature,
    'private.eva_invoice_document_filtered(c uuid, k text, kind text, first_day date, last_day date, page integer, filter text, opts jsonb)'),
    ordering,$sql$
  and (nullif(opts->>'reference','') is null or strpos(upper(s.doc->>'number'),upper(left(opts->>'reference',24)))>0)
  and (opts->>'dueFrom' is null or private.eva_customer_history_date(s.doc->>'due') >= (opts->>'dueFrom')::date)
  and (opts->>'dueTo' is null or private.eva_customer_history_date(s.doc->>'due') <= (opts->>'dueTo')::date)
  and (opts->>'amountMin' is null or (case when s.doc->>'amount' ~ '^-?[0-9]{1,16}(\.[0-9]{1,2})?$' then (s.doc->>'amount')::numeric end) >= (opts->>'amountMin')::numeric)
  and (opts->>'amountMax' is null or (case when s.doc->>'amount' ~ '^-?[0-9]{1,16}(\.[0-9]{1,2})?$' then (s.doc->>'amount')::numeric end) <= (opts->>'amountMax')::numeric)
  and (opts->>'balanceMin' is null or (case when s.doc->>'balance' ~ '^-?[0-9]{1,16}(\.[0-9]{1,2})?$' then (s.doc->>'balance')::numeric end) >= (opts->>'balanceMin')::numeric)
  and (opts->>'balanceMax' is null or (case when s.doc->>'balance' ~ '^-?[0-9]{1,16}(\.[0-9]{1,2})?$' then (s.doc->>'balance')::numeric end) <= (opts->>'balanceMax')::numeric)
  and (coalesce(opts->>'incomplete','false') <> 'true' or s.doc->>'amount' is null
       or s.doc->>'balance' is null or private.eva_customer_history_date(s.doc->>'due') is null)
  order by case opts->>'order' when 'issuedAsc' then s.issued end asc nulls last,
    case opts->>'order' when 'dueAsc' then private.eva_customer_history_date(s.doc->>'due') end asc nulls last,
    case opts->>'order' when 'amountDesc' then (case when s.doc->>'amount' ~ '^-?[0-9]{1,16}(\.[0-9]{1,2})?$' then (s.doc->>'amount')::numeric end) end desc nulls last,
    case opts->>'order' when 'balanceDesc' then (case when s.doc->>'balance' ~ '^-?[0-9]{1,16}(\.[0-9]{1,2})?$' then (s.doc->>'balance')::numeric end) end desc nulls last,
    s.issued desc nulls last,s.id
$sql$);
end
$filters$;

revoke all on function private.eva_invoice_document_filtered(uuid,text,text,date,date,integer,text,jsonb)
  from public,anon,authenticated,service_role;

-- Enrich only the already authorized and paginated invoice results.
create function public.eva_customer_invoice_evidence_page(
  c uuid, k text, first_day date, last_day date, page integer, filter text, opts jsonb default '{}'::jsonb
)
returns table(id text, document jsonb)
language sql stable security definer set search_path='' as $$
  with permitted as materialized (
    select d.id,d.document,d.position
    from private.eva_invoice_document_filtered(c,k,'invoice',first_day,last_day,page,filter,opts)
      with ordinality d(id,document,position)
  ), linked as materialized (
    select d.id,a.payment_id,a.line_unique_key,
      case when a.payload->>'applied_amount' ~ '^[0-9]{1,12}(\.[0-9]{1,2})?$'
           then (a.payload->>'applied_amount')::numeric*100 end cents,
      private.eva_customer_history_date(p.payload->>'transaction_date') paid_on,
      private.eva_customer_history_date(a.payload->>'payment_date') application_day
    from permitted d
    join eva_sync.payment_applications a on (a.company_id,a.applied_transaction_id)=(c,d.id)
    join eva_sync.payments p on (p.company_id,p.internal_id)=(c,a.payment_id)
    where a.payload->>'customer_id'=k and p.payload->>'customer_id'=k
      and a.payload->>'applied_document_number'=d.document->>'number'
      and a.payload->>'applied_transaction_type'='Invoice'
      and a.payload->>'transaction_type'='Payment' and a.applied_link_type='Payment'
      and a.payload->>'is_posting'='Yes' and p.payload->>'status'='Deposited'
      and a.payload->>'exchange_rate' ~ '^1(\.0+)?$'
      and upper(p.payload->>'currency')=upper(d.document->>'currency')
      and nullif(a.line_unique_key,'') is not null
      and not eva_sync.document_excluded(c,'payment',a.payment_id)
  ), verified as (
    select id,payment_id,line_unique_key,min(cents) cents
    from linked
    group by id,payment_id,line_unique_key
    having count(*)=1 and bool_and(cents>0 and paid_on=application_day)
  ), totals as (
    select id,sum(cents) cents,count(*) application_count
    from verified group by id
  )
  select d.id,d.document || jsonb_build_object(
    'observedPaymentApplications',t.application_count,
    'observedAppliedPayments',t.cents
  )
  from permitted d left join totals t on t.id=d.id and exists(
    select from private.eva_exact_document_rows(c,d.document->>'number','general') authorized
    where (authorized.id,authorized.kind)=(d.id,'invoice') and authorized.show_financial_detail
  )
  order by d.position
$$;
revoke all on function public.eva_customer_invoice_evidence_page(uuid,text,date,date,integer,text,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.eva_customer_invoice_evidence_page(uuid,text,date,date,integer,text,jsonb)
  to authenticated;
notify pgrst,'reload schema';
commit;
