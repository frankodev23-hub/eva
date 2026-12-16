begin;
set local lock_timeout='2s';

create table private.eva_sales_verified_noop_rollback(signature regprocedure primary key,definition text not null);
revoke all on private.eva_sales_verified_noop_rollback from public,anon,authenticated,service_role;

create function private.eva_sales_same_published_capture(c uuid,r uuid,prior uuid)
returns boolean language sql stable set search_path='' as $$
  select exists(
    select from eva_sync.sync_runs candidate join eva_sync.sync_runs published
      on (published.company_id,published.id)=(candidate.company_id,prior)
    where (candidate.company_id,candidate.id)=(c,r)
      and candidate.source='salesDetails' and published.source='salesDetails'
      and candidate.status='validated' and published.status='validated'
      and candidate.stage_manifest is not null and candidate.stage_manifest=published.stage_manifest
      and candidate.expected_rows>0 and candidate.expected_rows=published.expected_rows
      and candidate.received_rows=candidate.expected_rows and published.received_rows=published.expected_rows
      and (select coalesce(sum(b.row_count),0) from eva_sync.sync_batches b
           where (b.company_id,b.run_id)=(c,r))=candidate.expected_rows
      and not exists(
        select from (
          (select b.batch_no,b.row_count,b.payload_sha256 from eva_sync.sync_batches b
           where (b.company_id,b.run_id)=(c,r)
           except
           select b.batch_no,b.row_count,b.payload_sha256 from eva_sync.sync_batches b
           where (b.company_id,b.run_id)=(c,prior))
          union all
          (select b.batch_no,b.row_count,b.payload_sha256 from eva_sync.sync_batches b
           where (b.company_id,b.run_id)=(c,prior)
           except
           select b.batch_no,b.row_count,b.payload_sha256 from eva_sync.sync_batches b
           where (b.company_id,b.run_id)=(c,r))
        ) differences
      )
  )
$$;
revoke all on function private.eva_sales_same_published_capture(uuid,uuid,uuid) from public,anon,authenticated,service_role;

do $install$
declare
  publisher constant regprocedure := 'public.eva_sales_live_publish(uuid,uuid,uuid,date,timestamptz,uuid[])';
  preparation constant regprocedure := 'public.eva_sales_prepare_batch(uuid,uuid,uuid,bigint,integer)';
  original text := pg_get_functiondef(publisher);
  prep text := pg_get_functiondef(preparation);
  marker constant text := '  -- If line keys disappeared from a document, cross-check the whole document using';
  prep_marker constant text := '  if exists(select from private.eva_sales_batch_jobs b where b.company_id=c and b.run_id<>r) then';
begin
  if strpos(original,marker)=0 or strpos(original,'corroborated as materialized')=0
     or strpos(prep,prep_marker)=0 then
    raise exception 'Unexpected sales publication definitions';
  end if;
  insert into private.eva_sales_verified_noop_rollback values(publisher,original),(preparation,prep);
  execute replace(original,marker,$new$
  -- The previous global checkpoint is the witness of complete coverage.
  -- Compare all server-generated batch receipts before using that witness.
  if not baseline and not priority and previous.modified_day=observed_day
     and private.eva_sales_same_published_capture(target_company,target_run,previous.run_id) then
    delete from private.eva_sales_batch_lines where (company_id,run_id)=(target_company,target_run);
    delete from private.eva_sales_batch_documents where (company_id,run_id)=(target_company,target_run);
    delete from private.eva_sales_batch_jobs where (company_id,run_id)=(target_company,target_run);
    delete from eva_sync.staging_rows where (company_id,run_id)=(target_company,target_run);
    update eva_compact.sales_live_checkpoint set observed_at=opened_at,run_id=target_run
      where company_id=target_company;
    return jsonb_build_object('documents',0,'identical_capture',true,'provisional',true);
  end if;
$new$||marker);
  execute replace(prep,prep_marker,$new$
  if exists(select from eva_compact.sales_live_checkpoint prior
    join eva_sync.sync_jobs w on (w.company_id,w.id)=(c,capture.job_id)
    where prior.company_id=c and w.mode='modified'
      and w.date_from=prior.modified_day and w.date_to=prior.modified_day
      and private.eva_sales_same_published_capture(c,r,prior.run_id)) then
    return jsonb_build_object('cursor',cursor_doc,'prepared',capture.expected_rows,'total',capture.expected_rows,
      'ready',true,'identical_capture',true);
  end if;
$new$||prep_marker);
end
$install$;
notify pgrst,'reload schema';
commit;
