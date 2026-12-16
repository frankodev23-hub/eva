begin;
create role eva_inventory_archive_executor nologin nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
create schema eva_archive;
revoke all on schema eva_archive from public;
grant usage on schema eva_archive to eva_inventory_archive_executor;

create table eva_archive.company_access (login name not null, company_id uuid not null, primary key(login,company_id));
revoke all on eva_archive.company_access from public;
create function eva_archive.authorize(c uuid) returns void
language plpgsql stable security definer set search_path='' as $$
begin
  if not exists(select from eva_archive.company_access a where a.login=session_user and a.company_id=c) then
    raise exception 'Archive scope denied' using errcode='42501';
  end if;
end $$;

create function eva_archive.candidates(c uuid) returns setof text
language plpgsql stable security definer set search_path='' as $$
begin
  perform eva_archive.authorize(c);
  return query
select r.id::text||'|'||r.expected_rows::text
from eva_sync.sync_runs r
join eva_sync.sync_jobs j on (j.company_id,j.id)=(r.company_id,r.job_id)
join eva_sync.publication_pilot p on (p.company_id,p.source)=(r.company_id,r.source)
join eva_sync.sync_runs n on (n.company_id,n.id)=(p.company_id,p.run_id)
where r.company_id=c and r.source='inventory' and r.status='validated'
  and j.mode='all' and j.status='succeeded' and r.stage_manifest is not null
  and r.finished_at<now()-interval '60 minutes' and n.started_at>r.started_at
  and r.expected_rows between 1 and 30000 and r.received_rows=r.expected_rows
  and exists(select 1 from eva_sync.publication_history h where (h.company_id,h.run_id,h.source)=(r.company_id,r.id,r.source))
  and exists(select 1 from eva_sync.staging_rows s where (s.company_id,s.run_id)=(r.company_id,r.id))
  and not exists(select 1 from eva_sync.sync_checkpoints x where (x.company_id,x.run_id)=(r.company_id,r.id))
order by r.started_at desc limit 4;
end $$;

create function eva_archive.export_rows(c uuid,r uuid) returns setof text
language plpgsql stable security definer set search_path='' as $$
begin
  perform eva_archive.authorize(c);
  if not exists(select from eva_archive.candidates(c) as candidate where split_part(candidate,'|',1)=r::text) then
    raise exception 'Inventory run is outside the archive window' using errcode='42501';
  end if;
  return query select encode(convert_to(jsonb_build_array(s.batch_no,s.row_key,s.payload)::text,'UTF8'),'hex')
    from eva_sync.staging_rows s where (s.company_id,s.run_id)=(c,r) order by s.row_key;
end $$;

create function eva_archive.wal_bytes(c uuid) returns bigint
language plpgsql security definer set search_path='' as $$
begin
  perform eva_archive.authorize(c);
  if strpos(pg_get_functiondef('public.ev_recovery_window(uuid,text)'::regprocedure),'Capacity stop')=0
     or strpos(pg_get_functiondef('public.ev_stage_begin(uuid,text,text,integer,text)'::regprocedure),'Capacity stop')=0 then
    raise exception 'Expected inventory backpressure is not installed';
  end if;
  return (select coalesce(sum(size),0)::bigint from pg_ls_waldir());
end $$;

create or replace function eva_archive.retire(c uuid,r uuid,archive_sha text)
returns integer language plpgsql security definer set search_path='' as $$
declare
  original eva_sync.sync_runs%rowtype;
  started timestamptz := clock_timestamp();
  actual bigint;
  actual_hash text;
  removed integer;
begin
  perform eva_archive.authorize(c);
  if archive_sha is null or archive_sha !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid archive checksum';
  end if;
  if not pg_try_advisory_xact_lock(hashtextextended(c::text||':inventory',0)) then return 0; end if;
  select s.* into original from eva_sync.sync_runs s
  join eva_sync.sync_jobs j on (j.company_id,j.id)=(s.company_id,s.job_id)
  where (s.company_id,s.id)=(c,r) and s.source='inventory' and s.status='validated'
    and j.mode='all' and j.status='succeeded' and s.stage_manifest is not null
    and s.finished_at<clock_timestamp()-interval '60 minutes'
    and s.expected_rows between 1 and 30000 and s.received_rows=s.expected_rows
  for update of s;
  if not found then return 0; end if;

  if not exists(select from eva_sync.publication_history h
    where (h.company_id,h.run_id,h.source)=(c,r,'inventory'))
    or not exists(select from eva_sync.sync_reconciliation q where (q.company_id,q.run_id)=(c,r)
      and q.metric in ('incremental_load_rows','initial_load_rows') and q.status='matched'
      and q.expected=original.expected_rows and q.observed=original.expected_rows)
    or exists(select from eva_sync.sync_reconciliation q where (q.company_id,q.run_id)=(c,r)
      and q.status not in ('matched','not_applicable'))
    or exists(select from eva_sync.sync_checkpoints x where (x.company_id,x.run_id)=(c,r))
    or not exists(select from eva_sync.publication_pilot p
      join eva_sync.sync_runs n on (n.company_id,n.id)=(p.company_id,p.run_id)
      where (p.company_id,p.source)=(c,'inventory') and n.id<>r and n.started_at>original.started_at)
    or exists(select from eva_sync.sync_runs s where (s.company_id,s.source,s.status)=(c,'inventory','running'))
  then return 0; end if;

  -- Each original key must still be represented by identical inventory data,
  -- or by a later inventory row with an actual publication receipt.
  if exists(select from eva_sync.staging_rows s
    left join eva_sync.inventory i on (i.company_id,i.item_id,i.location_id)=(c,s.row_key->>0,s.row_key->>1)
    where (s.company_id,s.run_id)=(c,r) and (i.item_id is null
      or (i.payload is distinct from s.payload and not exists(
        select from eva_sync.sync_runs n
        join eva_sync.publication_history h on (h.company_id,h.run_id,h.source)=(n.company_id,n.id,n.source)
        where (n.company_id,n.id,n.source)=(c,i.run_id,'inventory') and n.started_at>original.started_at)))
  ) then return 0; end if;

  select count(*),encode(sha256(convert_to(string_agg(
    encode(convert_to(jsonb_build_array(s.batch_no,s.row_key,s.payload)::text,'UTF8'),'hex'),
    E'\n' order by s.row_key)||E'\n','UTF8')),'hex')
  into actual,actual_hash from eva_sync.staging_rows s where (s.company_id,s.run_id)=(c,r);
  if actual<>original.expected_rows or actual_hash is distinct from archive_sha then
    raise exception 'Archive does not match complete inventory staging';
  end if;

  delete from eva_sync.staging_rows s where (s.company_id,s.run_id)=(c,r);
  get diagnostics removed=row_count;
  if removed<>actual then raise exception 'Unexpected cleanup count'; end if;
  insert into eva_sync.maintenance_history
    (started_at,finished_at,duration_ms,status,candidates,removed_rows,details,errors,expired_records)
  select started,clock_timestamp(),(extract(epoch from clock_timestamp()-started)*1000)::bigint,
    'completed',1,least(4000,removed-n),jsonb_build_array(jsonb_build_object(
      'source','inventory','run_id',r,'archive_sha256',archive_sha,'archive_rows',removed,
      'audit_slice_offset',n)), '[]'::jsonb,0
  from generate_series(0,removed-1,4000) n;
  return removed;
end
$$;

revoke execute on all functions in schema eva_archive from public;
grant execute on function eva_archive.candidates(uuid), eva_archive.export_rows(uuid,uuid),
  eva_archive.retire(uuid,uuid,text), eva_archive.wal_bytes(uuid) to eva_inventory_archive_executor;
commit;
