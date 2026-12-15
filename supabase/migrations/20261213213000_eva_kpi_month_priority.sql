begin;
set local lock_timeout='2s';

create or replace function eva_compact.kpi_prepare_next()
returns text language plpgsql set search_path='' set lock_timeout='250ms' as $$
declare
  work record;
begin
  if not pg_try_advisory_xact_lock(816204200) or
    exists(select from eva_sync.scheduler_pilot where expires_at>clock_timestamp()) then
    return 'busy';
  end if;

  -- Refresh a changed month before warming the derived common results.
  select i.company_id,i.month_start::text task,null::date lo,null::date hi,i.month_start into work
  from eva_compact.reporting_indexed_months i
  left join eva_compact.kpi_month_generation g using(company_id,month_start)
  left join eva_compact.kpi_typed_month t using(company_id,month_start)
  where (g.built_at is distinct from i.built_at or t.built_at is distinct from i.built_at
    or g.exclusions is distinct from eva_compact.kpi_exclusions(i.company_id,i.month_start,i.month_start))
    and not exists(select from eva_compact.kpi_retry x where (x.company_id,x.task)=(i.company_id,i.month_start::text)
      and x.retry_at>clock_timestamp())
  order by i.month_start desc,i.company_id limit 1;

  if not found then
    select r.company_id,r.slot task,r.lo,r.hi,null::date as month_start into work
    from eva_compact.kpi_common_ranges() r
    where eva_compact.kpi_archive_free(r.company_id)
      and not exists(select from eva_compact.kpi_retry x
        where (x.company_id,x.task)=(r.company_id,r.slot) and x.retry_at>clock_timestamp())
      and not exists(select from eva_compact.kpi_common_result x
        where (x.company_id,x.slot,x.first_day,x.last_day)=(r.company_id,r.slot,r.lo,r.hi)
        and x.generation=eva_compact.kpi_generation(r.company_id,r.lo,r.hi))
    order by r.hi desc,(r.hi-r.lo) limit 1;
    if not found then return 'idle'; end if;
  end if;

  begin
    if work.month_start is null then
      if not eva_compact.kpi_fill_result(work.company_id,work.task,work.lo,work.hi) then return 'busy'; end if;
    else
      if not pg_try_advisory_xact_lock(hashtextextended(work.company_id::text||':'||work.month_start::text,46000)) then
        return 'busy';
      end if;
      perform eva_compact.kpi_build_month(work.company_id,work.month_start);
    end if;
    delete from eva_compact.kpi_retry where (company_id,task)=(work.company_id,work.task);
    return 'completed';
  exception when query_canceled or lock_not_available or deadlock_detected or serialization_failure then
    insert into eva_compact.kpi_retry values(work.company_id,work.task,clock_timestamp()+interval '5 minutes',sqlstate)
    on conflict(company_id,task) do update set retry_at=excluded.retry_at,error_code=excluded.error_code;
    return 'deferred';
  end;
end
$$;
commit;
