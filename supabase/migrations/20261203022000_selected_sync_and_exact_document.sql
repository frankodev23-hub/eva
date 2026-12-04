begin;

alter table public.eva_transaction_archive_runs add column target_kind text
  check (target_kind in ('invoice','credit','other'));
alter table public.eva_transaction_archive_runs add column target_reference text;

create function public.start_eva_selected_transaction_sync(target_company uuid, document_kind text, document_number text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare run jsonb;
begin
  if document_kind is null or document_kind not in ('invoice','credit','other') or
    (document_number is not null and
      (document_kind='other' or document_number !~ (case when document_kind='invoice' then '^INV[0-9]{1,18}$' else '^CM[0-9]{1,18}$' end)))
  then raise exception 'Tipo o número de documento inválido.'; end if;
  run:=public.start_eva_transaction_archive(target_company,false);
  update public.eva_transaction_archive_runs
    set target_kind=document_kind,target_reference=document_number where run_id=(run->>'id')::uuid;
  return run;
end
$$;
revoke all on function public.start_eva_selected_transaction_sync(uuid,text,text) from public,anon,authenticated;
grant execute on function public.start_eva_selected_transaction_sync(uuid,text,text) to authenticated;

create or replace function public.stage_eva_transaction_archive(target_company uuid,target_run uuid, document_kind text, first_day date,last_day date, records jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare run public.eva_transaction_archive_runs; batch daterange;
begin
  run := private.eva_archive_run(target_company,target_run);
  if first_day is null or last_day is null or first_day<run.starts_on or last_day>run.ends_on or first_day>last_day
    or document_kind not in ('invoice','credit','other') or jsonb_typeof(records) is distinct from 'array'
    or octet_length(records::text)>8388608 then raise exception 'Lote fuera del período o inválido.'; end if;
  if exists(select 1 from jsonb_array_elements(records) r where
    coalesce(r->>'id','') !~ '^([1-9][0-9]{0,17})?$'
    or coalesce(r->>'type','')='' or coalesce(r->>'kind','')<>document_kind
    or coalesce(r->>'customerId','') !~ '^([1-9][0-9]{0,17})?$'
    or coalesce(r->>'number','')=''
    or (run.target_reference is not null and
      (upper(r->>'number')<>run.target_reference or document_kind<>run.target_kind))
    or (run.full_history and nullif(r->>'created','')::date is null)
    or (r->>'date')::date is null
    or ((r->>'date')::date not between first_day and last_day
      and run.target_reference is null and (run.full_history or r->>'dateSource' is distinct from 'created'))
    or (r->>'amount' is not null
      and coalesce(r->>'amount','') !~ '^-?[0-9]{1,15}$')
    or (document_kind<>'other' and r->>'balance' is not null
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
        document=eva_transaction_archive.document || excluded.document
    where eva_transaction_archive.transaction_date is distinct from excluded.transaction_date
       or eva_transaction_archive.document is distinct from eva_transaction_archive.document || excluded.document;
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
