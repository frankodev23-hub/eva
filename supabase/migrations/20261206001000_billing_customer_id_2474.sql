begin;

create or replace function public.read_eva_billing_documents(target_company uuid, first_day date, last_day date)
returns table(id text, document jsonb)
language sql stable security definer set search_path='' as $$
  select a.record_id, a.document || jsonb_strip_nulls(jsonb_build_object(
    'territory', coalesce(nullif(btrim(a.document->>'territory'), ''), nullif(btrim(c.fields->>'CAD Territory'), '')),
    'seller', coalesce(nullif(btrim(a.document->>'seller'), ''), nullif(btrim(c.fields->>'Sales Rep'), '')),
    'location', coalesce(nullif(btrim(a.document->>'location'), ''), nullif(btrim(c.fields->>'Customer Location'), ''))
  ))
  from public.eva_transaction_archive a
  left join public.customers c on c.company_id = a.company_id
    and c.internal_id = nullif(btrim(a.document->>'customerId'), '')
  where a.company_id=target_company
    and a.kind in ('invoice','credit')
    and a.transaction_date between first_day and last_day
    and lower(btrim(a.document->>'status'))='open'
    and private.can_manage_route_catalog(target_company)
    and private.eva_archive_document_access(target_company,a.document,a.kind)
  order by a.transaction_date, a.kind, a.record_id
$$;
revoke all on function public.read_eva_billing_documents(uuid,date,date) from public,anon,authenticated;
grant execute on function public.read_eva_billing_documents(uuid,date,date) to authenticated;

commit;
