-- Run in a private psql session as the database administrator. Decompress
-- the verified .hex.gz locally and \copy its one-column hex lines into
-- eva_inventory_archive_input. Call the temporary function with the tenant,
-- run UUID and SHA-256 recorded by maintenance. This restores only staging.
create temporary table eva_inventory_archive_input (
  hex_line text not null check(hex_line ~ '^([0-9a-f]{2})+$')
);

create function pg_temp.eva_restore_inventory_archive(c uuid,r uuid,archive_sha text)
returns integer language plpgsql set search_path='' set lock_timeout='2s' as $$
declare
  expected bigint;
  actual bigint;
  restored integer;
  digest text;
begin
  if not pg_try_advisory_xact_lock(hashtextextended(c::text||':inventory',0)) then
    raise exception 'Inventory staging is busy';
  end if;
  select expected_rows into strict expected from eva_sync.sync_runs
    where (company_id,id,source,status)=(c,r,'inventory','validated') for update;
  if expected not between 1 and 30000 or not exists(
    select from eva_sync.maintenance_history h
    cross join lateral jsonb_array_elements(h.details) d
    where d->>'run_id'=r::text and d->>'archive_sha256'=archive_sha
      and (d->>'archive_rows')::bigint=expected
  ) then raise exception 'Archive receipt missing or inconsistent'; end if;

  create temporary table eva_inventory_archive_decoded on commit drop as
  select (v.row->>0)::integer as batch_no, v.row->1 as row_key, v.row->2 as payload, a.hex_line
  from pg_temp.eva_inventory_archive_input a
  cross join lateral (select convert_from(decode(a.hex_line,'hex'),'UTF8')::jsonb as row) v;
  alter table pg_temp.eva_inventory_archive_decoded add primary key (row_key);
  select count(*),encode(sha256(convert_to(string_agg(hex_line,E'\n' order by row_key)||E'\n','UTF8')),'hex')
    into actual,digest from pg_temp.eva_inventory_archive_decoded;
  if actual<>expected or digest is distinct from archive_sha then raise exception 'Archive verification failed'; end if;
  if exists(select from pg_temp.eva_inventory_archive_decoded d
    join eva_sync.staging_rows s on (s.company_id,s.run_id,s.row_key)=(c,r,d.row_key)
    where (s.batch_no,s.payload) is distinct from (d.batch_no,d.payload))
  then raise exception 'Existing staging differs from archive'; end if;

  insert into eva_sync.staging_rows(company_id,run_id,batch_no,row_key,payload)
    select c,r,batch_no,row_key,payload from pg_temp.eva_inventory_archive_decoded
    on conflict(company_id,run_id,row_key) do nothing;
  get diagnostics restored=row_count;
  return restored;
end
$$;
