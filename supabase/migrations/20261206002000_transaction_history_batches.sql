begin;

-- Resolución de documentos históricos que no traen Document ID.
create index if not exists eva_archive_native_document_number_idx
  on public.eva_transaction_archive(company_id, kind, lower(document->>'number'))
  where record_id not like 'csv:%';

create or replace function private.apply_eva_transaction_records(target_company uuid,records jsonb)
returns bigint language plpgsql security definer set search_path='' as $$
declare changed bigint;
begin
  with incoming as (
    select r->>'kind' as kind,r as document,nullif(r->>'id','') as net_id,
      'csv:' || md5(lower(case when r->>'kind'='other' then r->>'type' else r->>'kind' end)
        || ':' || lower(r->>'number')) as csv_id
    from jsonb_array_elements(records) r
  ), resolved as (
    select i.*,coalesce(i.net_id,
      (select a.record_id from public.eva_transaction_archive a
       where a.company_id=target_company and a.kind=i.kind and a.record_id not like 'csv:%'
         and lower(a.document->>'number')=lower(i.document->>'number')
         and (i.kind<>'other' or lower(a.document->>'type')=lower(i.document->>'type'))),i.csv_id) as resolved_id
    from incoming i
  )
  insert into public.eva_transaction_archive(company_id,kind,record_id,transaction_date,document)
  select target_company,r.kind,r.resolved_id,(r.document->>'date')::date,
    coalesce(previous.document,'{}'::jsonb) ||
    coalesce((select jsonb_object_agg(key,value) from jsonb_each(r.document)
      where value not in ('null'::jsonb,'""'::jsonb)),'{}'::jsonb)
  from resolved r
  left join public.eva_transaction_archive previous on previous.company_id=target_company
    and previous.kind=r.kind and previous.record_id=r.csv_id
  on conflict(company_id,kind,record_id) do update
    set transaction_date=excluded.transaction_date,
        document=eva_transaction_archive.document || excluded.document
    where eva_transaction_archive.transaction_date is distinct from excluded.transaction_date
       or eva_transaction_archive.document is distinct from eva_transaction_archive.document || excluded.document;
  get diagnostics changed=row_count;
  with placeholder_keys as materialized (
    select distinct r->>'kind' as kind,
      'csv:' || md5(lower(case when r->>'kind'='other' then r->>'type' else r->>'kind' end)
        || ':' || lower(r->>'number')) as record_id
    from jsonb_array_elements(records) r
    where nullif(r->>'id','') is not null
  )
  delete from public.eva_transaction_archive placeholder
  using placeholder_keys k
  where placeholder.company_id=target_company
    and placeholder.kind=k.kind and placeholder.record_id=k.record_id
    and placeholder.record_id like 'csv:%';
  return changed;
end
$$;
revoke all on function private.apply_eva_transaction_records(uuid,jsonb) from public,anon,authenticated;

create or replace function public.apply_eva_historical_transaction_batch(target_company uuid,target_run uuid)
returns integer language plpgsql security definer set search_path='' as $$
declare run public.eva_transaction_archive_runs; expected datemultirange;
  batch public.eva_transaction_archive_batches; records jsonb; remaining jsonb;
begin
  run := private.eva_archive_run(target_company,target_run);
  if not run.full_history then raise exception 'Este guardado por lotes es solo para la carga histórica.'; end if;
  expected := datemultirange(daterange(run.starts_on,run.ends_on,'[]'));
  if exists (
    select from unnest(array['invoice','credit','other']) k(kind)
    where (select range_agg(b.span) from public.eva_transaction_archive_batches b
      where b.run_id=target_run and b.kind=k.kind) is distinct from expected
  ) then raise exception 'Faltan períodos de la carga histórica.'; end if;
  select b.* into batch from public.eva_transaction_archive_batches b
  where b.run_id=target_run and jsonb_array_length(b.documents)>0
  order by lower(b.span), b.kind limit 1;
  if not found then return 0; end if;
  select coalesce(jsonb_agg(value order by ordinality) filter (where ordinality<=500),'[]'::jsonb),
    coalesce(jsonb_agg(value order by ordinality) filter (where ordinality>500),'[]'::jsonb)
  into records,remaining from jsonb_array_elements(batch.documents) with ordinality;
  perform private.apply_eva_transaction_records(target_company,records);
  update public.eva_transaction_archive_batches set documents=remaining
    where run_id=target_run and kind=batch.kind and span=batch.span;
  update public.eva_transaction_archive_runs set expires_at=now()+interval '10 minutes' where run_id=target_run;
  return jsonb_array_length(records);
end
$$;
revoke all on function public.apply_eva_historical_transaction_batch(uuid,uuid) from public,anon,authenticated;
grant execute on function public.apply_eva_historical_transaction_batch(uuid,uuid) to authenticated;

commit;
