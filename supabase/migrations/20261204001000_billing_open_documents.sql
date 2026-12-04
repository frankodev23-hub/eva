begin;

alter table private.eva_netsuite_sync_schedule enable row level security;

create function public.read_eva_billing_documents(target_company uuid, first_day date, last_day date)
returns table(id text, document jsonb)
language sql stable security definer set search_path='' as $$
  select a.record_id, a.document
  from public.eva_transaction_archive a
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
