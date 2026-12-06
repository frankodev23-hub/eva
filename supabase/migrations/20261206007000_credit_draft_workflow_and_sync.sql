begin;

alter table public.credit_drafts
  add column workflow_status text not null default 'saved' check (workflow_status in ('saved','consulted','sent')),
  add column netsuite_document_number text;

update public.credit_drafts set workflow_status='consulted'
where jsonb_typeof(details->'history')='object';

revoke insert, update on public.credit_drafts from authenticated;
grant insert (company_id, credit_date, po, customer_name, details, updated_at, workflow_status)
  on public.credit_drafts to authenticated;
grant update (credit_date, po, customer_name, details, updated_at, workflow_status)
  on public.credit_drafts to authenticated;

create function public.reconcile_eva_credit_draft_documents(target_company uuid)
returns integer language plpgsql security definer set search_path='' as $$
declare linked integer;
begin
  if not coalesce(private.can_sync_eva_netsuite(target_company),false) then
    raise exception using errcode='42501', message='Sin acceso a sincronizar créditos.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('eva-credit-cm:' || target_company::text,0));
  with candidates as (
    select d.id, upper(btrim(a.document->>'number')) as cm
    from public.credit_drafts d
    join public.eva_transaction_archive a on a.company_id=d.company_id and a.kind='credit'
      and a.transaction_date>=d.credit_date
      and upper(btrim(a.document->>'po'))=upper(btrim(d.po))
      and upper(btrim(a.document->>'number')) ~ '^CM[0-9]+$'
      and (case when nullif(a.document->>'customerId','') is not null
        then a.document->>'customerId'=d.details#>>'{shops,0,internal_id}'
        else private.followup_name_key(a.document->>'customer')=private.followup_name_key(d.customer_name) end)
    where d.company_id=target_company and d.workflow_status='sent' and d.netsuite_document_number is null
  ), unique_document as (
    select id,min(cm) as cm from candidates group by id having count(distinct cm)=1
  ), unique_draft as (
    select id,cm,count(*) over(partition by cm) as drafts from unique_document
  )
  update public.credit_drafts d set netsuite_document_number=m.cm,updated_at=now()
  from unique_draft m where d.id=m.id and m.drafts=1 and d.netsuite_document_number is null
    and not exists (select from public.credit_drafts used
      where used.company_id=target_company and used.netsuite_document_number=m.cm);
  get diagnostics linked=row_count;
  return linked;
end
$$;
revoke all on function public.reconcile_eva_credit_draft_documents(uuid) from public,anon,authenticated;
grant execute on function public.reconcile_eva_credit_draft_documents(uuid) to authenticated;

create or replace function public.claim_eva_netsuite_sync(target_company uuid, on_entry boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  claimed uuid;
  attempt_time timestamptz := now();
begin
  if not private.can_sync_eva_netsuite(target_company) then
    raise exception using errcode='42501', message='Sin acceso a sincronizar NetSuite.';
  end if;
  insert into private.eva_netsuite_sync_schedule as schedule
    (company_id, worker_id, lease_id, started_at, leased_until)
  values (target_company, auth.uid(), gen_random_uuid(), attempt_time, attempt_time + interval '15 minutes')
  on conflict (company_id) do update
    set worker_id=excluded.worker_id, lease_id=excluded.lease_id,
        started_at=excluded.started_at, leased_until=excluded.leased_until
    where schedule.leased_until<=attempt_time
      and (on_entry is true or greatest(schedule.started_at, coalesce(schedule.completed_at,schedule.started_at),schedule.leased_until) <= attempt_time - interval '5 minutes')
  returning lease_id into claimed;
  return claimed;
end
$$;

-- Preserve the installed November data sources and apply only the report corrections.
alter function private.credit_report_rows(uuid,date) rename to credit_report_rows_before_cm_workflow;
create function private.credit_report_rows(target_company uuid,target_month date)
returns table(row_key text,category text,cells jsonb)
language sql stable security definer set search_path='' as $$
  select r.row_key,r.category,
    case when r.category='PH' and d.netsuite_document_number is not null
      then jsonb_set(r.cells,'{2}',to_jsonb(d.netsuite_document_number))
      else r.cells end
  from private.credit_report_rows_before_cm_workflow(target_company,target_month) r
  left join public.credit_drafts d on d.company_id=target_company
    and d.id=case when split_part(r.row_key,':',1) ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
      then split_part(r.row_key,':',1)::uuid end
  where not (
    r.category='PH' and target_month=date '2026-11-01'
    and (nullif(btrim(r.cells->>2),'') is null and d.netsuite_document_number is null)
    and nullif(btrim(r.cells->>0),'') is null
    and coalesce(private.followup_name_key(r.cells->>3),'') in ('cassiano grocery','castellano grocery')
    and exists(select from public.companies c where c.id=target_company
      and c.netsuite_account='5616726' and lower(btrim(c.name))='cad import inc')
  )
$$;
revoke all on function private.credit_report_rows(uuid,date) from public,anon,authenticated;

commit;
