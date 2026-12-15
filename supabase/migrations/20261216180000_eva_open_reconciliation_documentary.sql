begin;

alter table private.eva_open_cert_attempts add column if not exists documentary_fingerprints jsonb;

create function public.eva_open_cert_publish_documentary(c uuid,h uuid,attempt uuid,rows jsonb,manifests jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  receipt private.eva_open_cert_attempts%rowtype;
  item jsonb;
  docs jsonb;
  ordinal integer;
  expected integer[]:=array[2895,2883,2883,2895];
  count_docs integer;
  distinct_docs integer;
  observed timestamptz;
  started timestamptz;
  previous_end timestamptz;
  cutoff timestamptz;
  canonical jsonb;
  reference jsonb;
  publication jsonb;
  expected_rows jsonb;
  missing jsonb;
  fingerprints jsonb:='[]'::jsonb;
  issues text[]:=array['independent_attestation_pending'];
begin
  perform public.ev_stage_authorize(c);
  if not private.eva_open_cert_lease(c,h) then raise insufficient_privilege; end if;
  select * into strict receipt from private.eva_open_cert_attempts a
  where (a.company_id,a.id,a.holder)=(c,attempt,h) for update;

  if receipt.finished_at is not null and receipt.evidence=manifests then
    return jsonb_build_object('run_id',receipt.run_id,'reasons',receipt.reasons,'fingerprints',receipt.documentary_fingerprints);
  end if;
  if receipt.run_id is not null or receipt.finished_at is not null then
    raise invalid_parameter_value using message='Attempt already bound';
  end if;
  if jsonb_typeof(manifests) is distinct from 'array' then raise invalid_parameter_value; end if;
  if jsonb_array_length(manifests)<>4 or pg_column_size(manifests)>5000000 then raise invalid_parameter_value; end if;

  cutoff:=clock_timestamp();
  for item,ordinal in select value,ordinality::int from jsonb_array_elements(manifests) with ordinality order by ordinality loop
    if item->>'report' is distinct from expected[ordinal]::text or coalesce(item->>'hash','') !~ '^[a-f0-9]{64}$'
      or coalesce(item->>'startedAt','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
      or coalesce(item->>'capturedAt','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
      or not pg_input_is_valid(item->>'startedAt','timestamp with time zone')
      or not pg_input_is_valid(item->>'capturedAt','timestamp with time zone') then
      raise invalid_parameter_value using message='Invalid documentary capture identity or hash';
    end if;
    started:=(item->>'startedAt')::timestamptz;
    observed:=(item->>'capturedAt')::timestamptz;
    if started<greatest(receipt.started_at,cutoff-interval '12 minutes')
      or started<previous_end or observed<started or observed>cutoff then
      raise invalid_parameter_value using message='Documentary capture outside its ordered attempt window';
    end if;
    previous_end:=observed;

    docs:=item->'documents';
    if jsonb_typeof(docs) is distinct from 'array' then raise invalid_parameter_value; end if;
    select count(*),count(distinct j->>0) into count_docs,distinct_docs from jsonb_array_elements(docs) j;
    if count_docs not between 1 and 30000 or count_docs<>distinct_docs
      or item->>'total' is distinct from count_docs::text then
      raise invalid_parameter_value using message='Documentary TOTAL or unique identities differ';
    end if;
    if exists(
      select from jsonb_array_elements(docs) j
      where jsonb_typeof(j) is distinct from 'array'
        or coalesce(j->>0,'') !~ '^[1-9][0-9]{0,17}$' or coalesce(j->>1,'') !~ '^[1-9][0-9]*$'
        or coalesce(j->>3,'') !~ '^[1-9][0-9]{0,17}$' or coalesce(j->>4,'') !~ '^(0|[1-9][0-9]{0,17})$'
        or coalesce(j->>5,'') !~ '^[1-9][0-9]{0,17}$'
        or coalesce(j->>11,'')='' or eva_sync.ev_modified(j->>6) is null or eva_sync.ev_modified(j->>10) is null
        or eva_sync.ev_modified(j->>10)>eva_sync.ev_modified(j->>6)
        or (expected[ordinal]=2883 and (j->>2 is distinct from 'USD' or coalesce(j->>7,'') !~ '^[1-9][0-9]*$'))
        or (expected[ordinal]=2895 and (j->>2 is not null or j->>7 is not null or j->>8 is not null or j->>9 is not null))
    ) then raise invalid_parameter_value using message='Documentary identities, dates or monetary fields invalid'; end if;
    if exists(select from jsonb_array_elements(docs) j
        where (j->>3)::numeric-(j->>4)::numeric<>(j->>5)::numeric) then
      raise invalid_parameter_value using message='Documentary amounts do not balance';
    end if;

    if expected[ordinal]=2895 and exists(
      select from (
        select (value->>0)::bigint id,lag((value->>0)::bigint) over(order by ordinality) previous_id
        from jsonb_array_elements(docs) with ordinality
      ) ordered where id<=previous_id
    ) then raise invalid_parameter_value using message='2895 identities out of order'; end if;

    select jsonb_agg(jsonb_build_array(j->>0,j->>1,j->>3,j->>4,j->>5,
      eva_sync.ev_modified(j->>6),eva_sync.ev_modified(j->>10),j->>11) order by j->>0)
    into canonical from jsonb_array_elements(docs) j;
    if ordinal=1 then reference:=canonical;
    elsif canonical is distinct from reference then
      raise invalid_parameter_value using message='Documentary populations or versions differ';
    end if;
    fingerprints:=fingerprints||jsonb_build_object('report',expected[ordinal],'raw_sha256',item->>'hash',
      'documents_sha256',encode(sha256(convert_to(docs::text,'UTF8')),'hex'));
  end loop;

  if manifests#>'{1,documents}' is distinct from manifests#>'{2,documents}' then
    raise invalid_parameter_value using message='Both 2883 manifests must agree on financial fields';
  end if;

  publication:=public.eva_open_cert_publish(c,h,attempt,rows);
  select * into strict receipt from private.eva_open_cert_attempts a
  where (a.company_id,a.id,a.holder)=(c,attempt,h);

  select jsonb_agg(jsonb_build_array(x.id,x.loc,x.currency,x.original::numeric(20,0)::text,
    x.paid::numeric(20,0)::text,x.remaining::numeric(20,0)::text,x.modified,x.customer,x.due,x.issued,
    coalesce(i.payload->>'created_at',''),i.payload->>'document_number') order by x.id)
  into expected_rows
  from private.eva_open_cert_rows(c,receipt.run_id) x
  join eva_sync.invoices i on (i.company_id,i.internal_id)=(c,x.id)
  where x.original=trunc(x.original) and x.paid=trunc(x.paid) and x.remaining=trunc(x.remaining);

  if expected_rows is distinct from manifests#>'{1,documents}' then
    raise invalid_parameter_value using message='Newly published rows differ from documentary evidence';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('internal_id',i.internal_id,'balance',i.payload->>'amount_remaining',
    'status',i.payload->>'status','last_modified_at',i.payload->>'last_modified_at',
    'confirmed_exclusion',eva_sync.document_excluded(c,'invoice',i.internal_id)) order by i.internal_id),'[]'::jsonb)
  into missing from eva_sync.invoices i
  where i.company_id=c and i.payload->>'currency'='USD' and eva_sync.ev_numeric(i.payload->>'amount_remaining')>0
    and not exists(select from eva_sync.open_balance_seen s
       where (s.company_id,s.source,s.internal_id,s.last_seen_run)=(c,'openInvoices',i.internal_id,receipt.run_id));

  if jsonb_array_length(missing) is distinct from (publication->>'missing_retained')::integer then
    raise invalid_parameter_value using message='Protected document count differs';
  end if;
  if jsonb_array_length(missing)>0 then issues:=array_prepend('unresolved_missing_documents',issues); end if;

  update private.eva_open_cert_attempts a
  set finished_at=clock_timestamp(),evidence=manifests,documents=count_docs,
    reasons=issues,protected_documents=missing,documentary_fingerprints=fingerprints
  where (a.company_id,a.id,a.run_id)=(c,attempt,receipt.run_id);

  return jsonb_build_object('run_id',receipt.run_id,'reasons',issues,'fingerprints',fingerprints);
end $$;

revoke all on function public.eva_open_cert_publish_documentary(uuid,uuid,uuid,jsonb,jsonb) from public,anon;
grant execute on function public.eva_open_cert_publish_documentary(uuid,uuid,uuid,jsonb,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
