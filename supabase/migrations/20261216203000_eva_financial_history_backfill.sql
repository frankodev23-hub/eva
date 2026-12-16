begin;
set local lock_timeout='2s';

-- Separate imported evidence from ordinary running, validated and published runs.
alter table eva_sync.sync_runs drop constraint sync_runs_status_check,
  add constraint sync_runs_status_check check
  (status in ('running','validated','published','failed','cancelled','historical_loaded')) not valid;

create table private.eva_financial_backfill (
  company_id uuid not null,
  source text not null,
  first_day date not null,
  last_day date not null,
  sha256 text not null check(sha256 ~ '^[0-9a-f]{64}$'),
  run_id uuid not null,
  result jsonb not null,
  primary key(company_id,source,first_day,last_day,sha256),
  foreign key(company_id,run_id,source) references eva_sync.sync_runs(company_id,id,source)
);
alter table private.eva_financial_backfill enable row level security;
revoke all on private.eva_financial_backfill from public,anon,authenticated,service_role;

create function private.eva_load_financial_history(
  c uuid, source_name text, first_day date, last_day date, file_sha text,
  captured_at timestamptz, file_bytes integer, expected integer, encoded text, payload_sha text
) returns jsonb language plpgsql set search_path='' as $$
declare
  def eva_sync.sync_sources%rowtype;
  result jsonb;
  rows jsonb;
  job uuid;
  run uuid;
  key_join text;
  conflicts text;
  doc_day text;
  doc_type text;
begin
  if source_name not in ('invoices','creditMemos','payments','paymentApplications')
    or not exists(select from public.companies where id=c and netsuite_account='5616726' and lower(btrim(name))='cad import inc')
    or first_day is null or last_day is null or first_day<date '2025-12-16' or last_day>date '2026-12-16'
    or last_day-first_day not between 0 and 30 or expected not between 1 and 10000
    or captured_at is null or captured_at>clock_timestamp() or file_bytes not between 1 and 8388608
    or file_sha is null or file_sha !~ '^[0-9a-f]{64}$'
    or encoded is null or octet_length(encoded)>12582912
    or encode(sha256(convert_to(encoded,'UTF8')),'hex') is distinct from payload_sha then
    raise exception 'Invalid historical financial manifest';
  end if;
  rows:=encoded::jsonb;
  if jsonb_typeof(rows) is distinct from 'array' or jsonb_array_length(rows) is distinct from expected then
    raise exception 'Historical financial count mismatch';
  end if;
  select * into strict def from eva_sync.sync_sources where source=source_name and not snapshot;
  if not pg_try_advisory_xact_lock(hashtextextended(c::text||':'||source_name,0)) then
    raise exception using errcode='55P03',message='Ordinary synchronization is using this source';
  end if;
  select h.result into result from private.eva_financial_backfill h
  where (h.company_id,h.source,h.first_day,h.last_day,h.sha256)=(c,source_name,$3,$4,file_sha);
  if found then return result||jsonb_build_object('reused',true); end if;
  if (eva_compact.capacity()->>'state') is distinct from 'ok' then raise exception 'Historical import capacity guard'; end if;
  if exists(select from eva_sync.sync_runs where company_id=c and source=source_name and status='running') then
    raise exception using errcode='55P03',message='Ordinary capture is in progress';
  end if;
  doc_day:=case when source_name='paymentApplications' then 'payment_date' else 'transaction_date' end;
  doc_type:=case source_name when 'invoices' then 'invoice' when 'creditMemos' then 'creditmemo' else 'payment' end;
  if exists(select from jsonb_array_elements(rows) x where jsonb_typeof(x)<>'object'
    or not (x ?& def.expected_headers)
    or exists(select from jsonb_each(x) a where jsonb_typeof(a.value)<>'string' or not(a.key=any(def.expected_headers)))
    or coalesce(private.legacy_route_date(x->>doc_day) between first_day and last_day,false)=false
    or exists(select from unnest(def.key_fields) k where btrim(coalesce(x->>k,''))=''
       and not(source_name='paymentApplications' and k in ('applied_transaction_id','applied_link_type')))) then
    raise exception 'Historical financial row is invalid or out of window';
  end if;
  if (select count(distinct (select jsonb_agg(btrim(x->>k) order by ord) from unnest(def.key_fields) with ordinality keys(k,ord)))
    from jsonb_array_elements(rows) x)<>expected then raise exception 'Duplicate historical financial key'; end if;

  insert into eva_sync.sync_jobs(company_id,source,mode,date_from,date_to,status)
  values(c,source_name,'historical',first_day,last_day,'succeeded') returning id into job;
  insert into eva_sync.sync_runs(company_id,job_id,source,started_at,finished_at,status,
    expected_rows,received_rows,bytes,charset,stage_manifest)
  values(c,job,source_name,captured_at,clock_timestamp(),'historical_loaded',
    expected,expected,file_bytes,'utf-8',file_sha) returning id into run;
  select string_agg(format('t.%I=btrim(x.payload->>%L)',k,k),' and '),
         string_agg(format('%I',k),',')
  into key_join,conflicts from unnest(def.key_fields) k;

  -- Retain the ordinary version on every collision, even if the capture differs.
  -- Ordinary upserts can replace an older imported version through their usual path.
  execute format($query$
    with batch as materialized (
      select x.payload,t.payload as existing,
        (x.payload->>'customer_id' ~ '^[0-9]+$' and u.internal_id is not null
          and x.payload->>$5 ~ '^[0-9]+$'
          and not eva_sync.document_excluded($1,$4,x.payload->>$5)
          and not ($6='paymentApplications' and x.payload->>'applied_transaction_type'='Invoice'
            and eva_sync.document_excluded($1,'invoice',x.payload->>'applied_transaction_id'))) is true as admissible
      from jsonb_array_elements($3) x(payload)
      left join eva_sync.customers u on (u.company_id,u.internal_id)=($1,x.payload->>'customer_id')
      left join eva_sync.%1$I t on t.company_id=$1 and %2$s
    ), inserted as (
      insert into eva_sync.%1$I(company_id,run_id,payload)
      select $1,$2,payload from batch where admissible and existing is null
      on conflict(company_id,%3$s) do nothing returning 1
    )
    select jsonb_build_object(
      'rows',count(*),'new',(select count(*) from inserted),'updated',0,
      'identical',count(*) filter(where admissible and existing=payload),
      'preserved',count(*) filter(where admissible and existing is not null and existing<>payload),
      'rejected',count(*) filter(where not admissible),
      'run_id',$2,'reused',false)
    from batch
  $query$,def.target_table,key_join,conflicts)
  into result using c,run,rows,doc_type,case when source_name='paymentApplications' then 'payment_id' else 'internal_id' end,source_name;
  if expected<>(result->>'new')::int+(result->>'identical')::int+(result->>'preserved')::int+(result->>'rejected')::int then
    raise exception 'Concurrent financial change; retry historical block';
  end if;
  insert into private.eva_financial_backfill values(c,source_name,first_day,last_day,file_sha,run,result);
  return result;
end
$$;
revoke all on function private.eva_load_financial_history(uuid,text,date,date,text,timestamptz,integer,integer,text,text)
from public,anon,authenticated,service_role;
commit;
