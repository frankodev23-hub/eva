begin;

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
    or (run.full_history and nullif(r->>'created','')::date is null)
    or (r->>'date')::date is null
    or ((r->>'date')::date not between first_day and last_day
      and (run.full_history or r->>'dateSource' is distinct from 'created'))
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

commit;
