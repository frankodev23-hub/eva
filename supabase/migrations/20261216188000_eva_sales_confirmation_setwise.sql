begin;
set local lock_timeout='2s';

-- Preserve the original publisher for an exact rollback. Its checkpoint and
-- projection writes remain in the same transaction.
create table private.eva_sales_confirmation_rollback(definition text not null);
revoke all on private.eva_sales_confirmation_rollback from public,anon,authenticated,service_role;

do $migration$
declare
  original text := pg_get_functiondef(
    'public.eva_sales_live_publish(uuid,uuid,uuid,date,timestamptz,uuid[])'::regprocedure);
  normalized text := replace(original, chr(13), '');
  patched text;
  old_block constant text := $old$
    and not exists (
      select from eva_sync.sync_runs r
      join eva_sync.sync_jobs j on (j.company_id,j.id)=(r.company_id,r.job_id)
      where r.company_id=target_company and r.id=any(confirmation_runs) and r.id<>target_run
        and r.source='salesDetails' and r.status='validated' and r.started_at>=opened_at
        and r.expected_rows=r.received_rows and r.expected_rows<30000
        and j.mode='modified' and j.date_from=d.check_day and j.date_to=d.check_day
        and d.data=(select jsonb_object_agg(s.payload->>'line_unique_key',s.payload) from eva_sync.staging_rows s
          where s.company_id=target_company and s.run_id=r.id and s.payload->>'internal_id'=d.doc::text)
    );$old$;
begin
  if strpos(normalized,replace(old_block,chr(13),''))=0 or strpos(normalized,'  with documents as (')=0 then
    raise exception 'Unexpected live publisher definition';
  end if;
  patched:=replace(normalized,'  with documents as (',$new$  with corroborated as materialized (
    select j.date_from as check_day,s.payload->>'internal_id' as doc,
           jsonb_object_agg(s.payload->>'line_unique_key',s.payload) as data
    from eva_sync.sync_runs r
    join eva_sync.sync_jobs j on (j.company_id,j.id)=(r.company_id,r.job_id)
    join eva_sync.staging_rows s on (s.company_id,s.run_id)=(r.company_id,r.id)
    where r.company_id=target_company and r.id=any(confirmation_runs) and r.id<>target_run
      and r.source='salesDetails' and r.status='validated' and r.started_at>=opened_at
      and r.expected_rows=r.received_rows and r.expected_rows<30000
      and j.mode='modified' and j.date_from=j.date_to
    group by j.date_from,r.id,s.payload->>'internal_id'
  ), documents as ($new$);
  patched:=replace(patched,replace(old_block,chr(13),''),$new$
    and not exists (
      select from corroborated a where a.check_day=d.check_day and a.doc=d.doc::text and a.data=d.data
    );$new$);
  insert into private.eva_sales_confirmation_rollback values(original);
  execute patched;
end
$migration$;
notify pgrst,'reload schema';
commit;
