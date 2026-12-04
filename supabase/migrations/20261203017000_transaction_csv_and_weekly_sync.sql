begin;

alter table public.eva_transaction_archive drop constraint eva_transaction_archive_kind_check,
  add constraint eva_transaction_archive_kind_check check (kind in ('invoice','credit','other'));
alter table public.eva_transaction_archive_batches drop constraint eva_transaction_archive_batches_kind_check,
  add constraint eva_transaction_archive_batches_kind_check check (kind in ('invoice','credit','other'));

create or replace function public.start_eva_transaction_archive(target_company uuid, full_history boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare new_id uuid := gen_random_uuid(); today date := (now() at time zone 'America/New_York')::date;
  first_day date; last_day date;
begin
  if private.receivables_snapshot_scope(target_company) is distinct from 'business' then raise exception 'Solo un administrador puede sincronizar NetSuite.'; end if;
  if full_history is false and not exists(select 1 from public.eva_transaction_archive_state s where s.company_id=target_company) then
    raise exception 'Importa primero el CSV histórico desde Configuración.';
  end if;
  first_day := case when full_history then date '2020-01-01' else today-7 end;
  last_day := case when full_history then today else today+7 end;
  delete from public.eva_transaction_archive_runs r where r.company_id=target_company and r.expires_at<=now();
  insert into public.eva_transaction_archive_runs as r values(target_company,new_id,auth.uid(),full_history,first_day,last_day,now()+interval '10 minutes')
  on conflict(company_id) do nothing;
  if not found then raise exception 'Ya hay una sincronización activa para esta empresa.'; end if;
  return jsonb_build_object('id',new_id,'from',first_day,'to',last_day);
end
$$;

create or replace function public.stage_eva_transaction_archive(target_company uuid,target_run uuid, document_kind text, first_day date,last_day date, records jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare run public.eva_transaction_archive_runs; batch daterange;
begin
  run := private.eva_archive_run(target_company,target_run);
  if first_day is null or last_day is null or first_day<run.starts_on or last_day>run.ends_on or first_day>last_day
    or document_kind not in ('invoice','credit','other') or jsonb_typeof(records) is distinct from 'array'
    or octet_length(records::text)>8388608 then raise exception 'Lote fuera del período o inválido.'; end if;
  if exists(select 1 from jsonb_array_elements(records) r where
    coalesce(r->>'id','') !~ '^[1-9][0-9]{0,17}$' or (document_kind<>'other' and coalesce(r->>'customer','')='')
    or coalesce(r->>'type','')='' or coalesce(r->>'kind','')<>document_kind
    or coalesce(r->>'customerId','') !~ '^([1-9][0-9]{0,17})?$'
    or coalesce(r->>'number','') !~ (case document_kind when 'invoice' then '^INV[0-9]+$' when 'credit' then '^CM[0-9]+$' else '.+' end)
    or (r->>'date')::date is null
    or ((r->>'date')::date not between first_day and last_day
      and (run.full_history or r->>'dateSource' is distinct from 'created'))
    or ((document_kind<>'other' or r->>'amount' is not null)
      and coalesce(r->>'amount','') !~ '^-?[0-9]{1,15}$')
    or (document_kind<>'other' and coalesce(r->>'balance','') !~ '^[0-9]{1,15}$')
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
  insert into public.eva_transaction_archive(company_id,kind,record_id,transaction_date,document)
  select target_company,b.kind,r->>'id',(r->>'date')::date,r
  from public.eva_transaction_archive_batches b cross join lateral jsonb_array_elements(b.documents) r
  where b.run_id=target_run
  on conflict(company_id,kind,record_id) do update set transaction_date=excluded.transaction_date,document=excluded.document;
  get diagnostics changed=row_count;
  insert into public.eva_transaction_archive_state values(target_company,now(),run.starts_on,run.ends_on)
  on conflict(company_id) do update set completed_at=excluded.completed_at,starts_on=least(eva_transaction_archive_state.starts_on,excluded.starts_on),ends_on=greatest(eva_transaction_archive_state.ends_on,excluded.ends_on);
  delete from public.eva_transaction_archive_batches where run_id=target_run;
  delete from public.eva_transaction_archive_runs where run_id=target_run;
  return changed;
end
$$;

create function private.eva_archive_document_access(target_company uuid, doc jsonb, document_kind text)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(private.company_access(target_company) in ('owner','admin'),false)
    or (document_kind='invoice' and private.sales_visit_access(target_company,doc->>'seller',doc->>'location',true))
    or exists (
      select 1 from public.customers c where c.company_id=target_company
        and (c.internal_id=nullif(doc->>'customerId','') or (
          nullif(doc->>'customerId','') is null and private.followup_name_key(doc->>'customer') in
            (private.followup_name_key(c.fields->>'Name'),private.followup_name_key(c.fields->>'Company Name'))
          and not exists(select 1 from public.customers duplicate where duplicate.company_id=c.company_id
            and duplicate.internal_id<>c.internal_id and private.followup_name_key(doc->>'customer') in
              (private.followup_name_key(duplicate.fields->>'Name'),private.followup_name_key(duplicate.fields->>'Company Name')))))
        and private.customer_quick_financial_access(target_company,c.internal_id)
        and (document_kind='credit' or (document_kind='invoice' and (private.billing_access(target_company)
          or private.receivables_snapshot_scope(target_company) is not null))
          or (document_kind='invoice' and private.sales_visit_access(target_company,c.fields->>'Sales Rep',c.fields->>'Customer Location',true)))
    )
$$;
revoke all on function private.eva_archive_document_access(uuid,jsonb,text) from public,anon,authenticated;

create function public.read_eva_transaction_archive(target_company uuid, document_kind text, search_term text default null)
returns table(kind text, id text, document jsonb)
language sql stable security definer set search_path='' as $$
  select a.kind,a.record_id,a.document
  from public.eva_transaction_archive a
  where a.company_id=target_company and a.kind=document_kind
    and (search_term is null or strpos(lower(concat_ws(' ',a.document->>'number',a.document->>'customer',a.document->>'type')),lower(btrim(search_term)))>0)
    and private.eva_archive_document_access(target_company,a.document,a.kind)
  order by a.transaction_date desc,a.record_id limit 100
$$;
revoke all on function public.read_eva_transaction_archive(uuid,text,text) from public,anon,authenticated;
grant execute on function public.read_eva_transaction_archive(uuid,text,text) to authenticated;

create or replace function public.read_eva_sales_archive(target_company uuid, first_day date, last_day date)
returns table(month date,updated_at timestamptz,invoices jsonb)
language sql stable security definer set search_path='' as $$
  with archive_state as (
    select completed_at from public.eva_transaction_archive_state s
    where s.company_id=target_company
  ), documents as (
    select date_trunc('month',a.transaction_date)::date as month,
      jsonb_agg(a.document || jsonb_build_object('id',a.record_id,'seller',coalesce(a.document->>'seller',''),
        'location',coalesce(a.document->>'location','')) order by a.transaction_date,a.record_id) as invoices
    from public.eva_transaction_archive a
    where a.company_id=target_company and a.kind='invoice' and a.transaction_date between first_day and last_day
      and (a.document->>'amount') is not null and exists(select 1 from archive_state)
      and private.eva_archive_document_access(target_company,a.document,'invoice')
    group by 1
  )
  select distinct on (r.month) r.month,r.updated_at,r.invoices
  from (
    select d.month,st.completed_at as updated_at,d.invoices from documents d cross join archive_state st
    union all
    select s.month,s.updated_at,s.invoices from public.sales_invoice_months s
    where s.company_id=target_company and s.month between first_day and last_day
      and private.receivables_snapshot_scope(target_company)='business'
      and not exists(select 1 from documents d where d.month=s.month)
  ) r order by r.month,r.updated_at desc

$$;
commit;
