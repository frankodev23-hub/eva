begin;

alter table public.eva_transaction_archive drop constraint eva_transaction_archive_record_id_check,
  add constraint eva_transaction_archive_record_id_check
    check (record_id ~ '^([1-9][0-9]{0,17}|csv:[a-f0-9]{32})$');
create index eva_transaction_archive_number on public.eva_transaction_archive(company_id,kind,lower(document->>'number'));

create or replace function public.stage_eva_transaction_archive(target_company uuid,target_run uuid, document_kind text, first_day date,last_day date, records jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare run public.eva_transaction_archive_runs; batch daterange;
begin
  run := private.eva_archive_run(target_company,target_run);
  if first_day is null or last_day is null or first_day<run.starts_on or last_day>run.ends_on or first_day>last_day
    or document_kind not in ('invoice','credit','other') or jsonb_typeof(records) is distinct from 'array'
    or octet_length(records::text)>8388608 then raise exception 'Lote fuera del período o inválido.'; end if;
  if exists(select 1 from jsonb_array_elements(records) r where
    (not run.full_history or coalesce(r->>'id','')<>'') and coalesce(r->>'id','') !~ '^[1-9][0-9]{0,17}$'
    or (not run.full_history and document_kind<>'other' and coalesce(r->>'customer','')='')
    or coalesce(r->>'type','')='' or coalesce(r->>'kind','')<>document_kind
    or coalesce(r->>'customerId','') !~ '^([1-9][0-9]{0,17})?$'
    or coalesce(r->>'number','') !~ (case when run.full_history then '.+' else case document_kind when 'invoice' then '^INV[0-9]+$' when 'credit' then '^CM[0-9]+$' else '.+' end end)
    or (run.full_history and nullif(r->>'created','')::date is null)
    or (r->>'date')::date is null
    or ((r->>'date')::date not between first_day and last_day
      and (run.full_history or r->>'dateSource' is distinct from 'created'))
    or (((not run.full_history and document_kind<>'other') or r->>'amount' is not null)
      and coalesce(r->>'amount','') !~ '^-?[0-9]{1,15}$')
    or (document_kind<>'other' and (not run.full_history or r->>'balance' is not null)
      and coalesce(r->>'balance','') !~ '^[0-9]{1,15}$')
    or (document_kind='other' and r->>'balance' is not null and (r->>'balance') !~ '^-?[0-9]{1,15}$')
  ) then raise exception 'El lote tiene documentos sin identidad, fecha o saldo verificable.'; end if;
  batch:=daterange(first_day,last_day,'[]');
  if exists(select 1 from public.eva_transaction_archive_batches b where b.run_id=target_run and b.kind=document_kind and b.span&&batch and b.span<>batch)
  then raise exception 'Hay lotes superpuestos.'; end if;
  insert into public.eva_transaction_archive_batches values(target_run,document_kind,batch,records)
  on conflict(run_id,kind,span) do update set documents=excluded.documents;
  update public.eva_transaction_archive_runs set expires_at=now()+interval '10 minutes' where run_id=target_run;
end
$$;

create or replace function public.finish_eva_transaction_archive(target_company uuid,target_run uuid)
returns bigint language plpgsql security definer set search_path='' as $$
declare run public.eva_transaction_archive_runs; expected datemultirange; changed bigint;
begin
  run:=private.eva_archive_run(target_company,target_run);
  expected:=datemultirange(daterange(run.starts_on,run.ends_on,'[]'));
  if (select range_agg(span) from public.eva_transaction_archive_batches where run_id=target_run and kind='invoice') is distinct from expected
    or (select range_agg(span) from public.eva_transaction_archive_batches where run_id=target_run and kind='credit') is distinct from expected
    or (select range_agg(span) from public.eva_transaction_archive_batches where run_id=target_run and kind='other') is distinct from expected
  then raise exception 'Faltan períodos de facturas o créditos. Se conservó el archivo anterior.'; end if;
  with incoming as (
    select b.kind,r as document,nullif(r->>'id','') as net_id,
      'csv:' || md5(lower(case when b.kind='other' then r->>'type' else b.kind end)
        || ':' || lower(r->>'number')) as csv_id
    from public.eva_transaction_archive_batches b cross join lateral jsonb_array_elements(b.documents) r
    where b.run_id=target_run
  ), resolved as (
    select i.*,coalesce(i.net_id,
      (select a.record_id from public.eva_transaction_archive a
       where a.company_id=target_company and a.kind=i.kind and a.record_id !~ '^csv:'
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
        document=eva_transaction_archive.document || excluded.document;
  get diagnostics changed=row_count;
  delete from public.eva_transaction_archive placeholder
  using public.eva_transaction_archive_batches b cross join lateral jsonb_array_elements(b.documents) r
  where b.run_id=target_run and placeholder.company_id=target_company and placeholder.kind=b.kind
    and nullif(r->>'id','') is not null
    and placeholder.record_id='csv:' || md5(lower(case when b.kind='other' then r->>'type' else b.kind end)
      || ':' || lower(r->>'number'));
  insert into public.eva_transaction_archive_state values(target_company,now(),run.starts_on,run.ends_on)
  on conflict(company_id) do update set completed_at=excluded.completed_at,starts_on=least(eva_transaction_archive_state.starts_on,excluded.starts_on),ends_on=greatest(eva_transaction_archive_state.ends_on,excluded.ends_on);
  delete from public.eva_transaction_archive_batches where run_id=target_run;
  delete from public.eva_transaction_archive_runs where run_id=target_run;
  return changed;
end
$$;

commit;
