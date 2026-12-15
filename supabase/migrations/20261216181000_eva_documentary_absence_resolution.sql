begin;
set local lock_timeout='3s';

create function private.eva_confirmed_invoice_exclusion(c uuid,id text,cutoff timestamptz)
returns boolean language sql stable set search_path='' as $$
  select exists(
    select from eva_sync.document_exclusions x join eva_sync.document_events e using(event_key)
    where (x.company_id,x.document_type,x.internal_id)=(c,'invoice',id)
      and (e.company_id,e.document_type,e.internal_id)=(c,'invoice',id)
      and e.origin='netsuite_saved_search_2890' and e.decision='confirmed'
      and e.effective_at<=cutoff and e.last_review_at<=cutoff
  )
$$;

create function private.eva_documentary_absences_resolved(c uuid,r uuid,cutoff timestamptz,result jsonb,protected jsonb)
returns boolean language sql stable set search_path='' as $$
  select case
    when result->>'missing_retained'='0' then true
    when r is null or cutoff is null or jsonb_typeof(protected) is distinct from 'array' then false
    when jsonb_array_length(protected)::text is distinct from result->>'missing_retained' then false
    else (
      select count(*)=count(distinct row->>'internal_id') and
        coalesce(bool_and(private.eva_confirmed_invoice_exclusion(c,row->>'internal_id',cutoff)),false)
      from jsonb_array_elements(protected) row
    ) end
$$;

create function private.eva_pending_documentary_ids(protected jsonb)
returns jsonb language sql immutable set search_path='' as $$
 select coalesce(jsonb_agg(id order by id),'[]'::jsonb)
 from (select row->>'internal_id' id from jsonb_array_elements(coalesce(protected,'[]'::jsonb)) row
       where row->>'resolution' is distinct from 'confirmed_exclusion' order by 1 limit 30) pending
$$;

revoke all on function private.eva_confirmed_invoice_exclusion(uuid,text,timestamptz),
 private.eva_documentary_absences_resolved(uuid,uuid,timestamptz,jsonb,jsonb),
 private.eva_pending_documentary_ids(jsonb) from public,anon,authenticated,service_role;

create table private.eva_documentary_resolution_backup(signature text primary key,definition text not null);
alter table private.eva_documentary_resolution_backup enable row level security;
revoke all on private.eva_documentary_resolution_backup from public,anon,authenticated,service_role;

do $patch$
declare signature text; original text; updated text;
begin
  foreach signature in array array['public.eva_open_cert_publish_documentary(uuid,uuid,uuid,jsonb,jsonb)',
    'public.eva_score_v2_step(uuid,uuid,integer)','public.eva_financial_observations(uuid,text[])'] loop
    original:=pg_get_functiondef(signature::regprocedure);
    insert into private.eva_documentary_resolution_backup values(signature,original);
    updated:=original;
    if signature like '%publish_documentary%' then
      updated:=replace(updated,'''confirmed_exclusion'',eva_sync.document_excluded(c,''invoice'',i.internal_id)',
        '''confirmed_exclusion'',private.eva_confirmed_invoice_exclusion(c,i.internal_id,receipt.published_at),
         ''resolution'',case when private.eva_confirmed_invoice_exclusion(c,i.internal_id,receipt.published_at)
                              then ''confirmed_exclusion'' else ''pending'' end');
      updated:=replace(updated,'if jsonb_array_length(missing)>0 then',
        'if not private.eva_documentary_absences_resolved(c,receipt.run_id,receipt.published_at,publication,missing) then');
      updated:=replace(updated,'''fingerprints'',receipt.documentary_fingerprints)',
        '''fingerprints'',receipt.documentary_fingerprints,''pending'',private.eva_pending_documentary_ids(receipt.protected_documents))');
      updated:=replace(updated,'''fingerprints'',fingerprints)',
        '''fingerprints'',fingerprints,''pending'',private.eva_pending_documentary_ids(missing))');
      if updated not like '%private.eva_pending_documentary_ids(missing)%'
        or updated not like '%private.eva_documentary_absences_resolved(c,receipt.run_id%' then
        raise exception 'Documentary publication contract changed';
      end if;
    elsif signature like '%score_v2_step%' then
      updated:=replace(updated,'p.result->>''missing_retained''=''0''',
        'private.eva_documentary_absences_resolved(c,a.run_id,a.published_at,p.result,a.protected_documents)');
    else
      updated:=replace(updated,'p.result->>''missing_retained''=''0''',
        'private.eva_documentary_absences_resolved(c,a.run_id,a.published_at,p.result,a.protected_documents)');
    end if;
    if updated=original then raise exception 'Expected predicate missing: %',signature;end if;
    execute updated;
  end loop;
end
$patch$;

notify pgrst,'reload schema';
commit;
