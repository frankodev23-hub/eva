begin;
set local lock_timeout='2s';

create table private.eva_inventory_payload_versions (
  company_id uuid not null,
  fingerprint bytea not null,
  payload jsonb not null,
  primary key(company_id,fingerprint)
);
create table private.eva_inventory_coverage (
  company_id uuid not null,
  item_id text not null,
  location_id text not null,
  fingerprint bytea not null,
  primary key(company_id,item_id,location_id),
  foreign key(company_id,fingerprint) references private.eva_inventory_payload_versions
);
create table private.eva_inventory_capture_archive (
  company_id uuid not null,
  run_id uuid not null,
  previous_run uuid,
  opened_at timestamptz not null,
  source_sha256 text not null,
  coverage_sha256 text not null,
  source_total integer not null,
  membership_delta jsonb not null,
  primary key(company_id,run_id),
  foreign key(company_id,run_id) references eva_sync.sync_runs(company_id,id),
  foreign key(company_id,previous_run) references private.eva_inventory_capture_archive(company_id,run_id)
);
revoke all on private.eva_inventory_payload_versions,private.eva_inventory_coverage,
  private.eva_inventory_capture_archive from public,anon,authenticated,service_role;

create function public.eva_inventory_publish_complete(
  c uuid,h uuid,attempt uuid,opened timestamptz,source_total integer,source_sha256 text,rows jsonb
) returns jsonb language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare
  headers text[];
  current_archive private.eva_inventory_capture_archive%rowtype;
  input_count integer;
  coverage_hash text;
  delta jsonb;
  job uuid;
  inserted integer;
  modified integer;
  missing integer;
  changed integer;
  matched integer;
  output jsonb;
begin
  perform public.ev_stage_authorize(c);
  perform 1 from eva_sync.scheduler_pilot
    where company_id=c and lease_id=h and expires_at>clock_timestamp() for update;
  if not found then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(c::text||':inventory',0));
  if attempt is null or opened is null or opened>clock_timestamp()
    or source_total is null or source_total not between 1 and 29999
    or source_sha256 is null or source_sha256 !~ '^[a-f0-9]{64}$'
    or jsonb_typeof(rows) is distinct from 'array' or pg_column_size(rows)>16*1024*1024
    or jsonb_array_length(rows) is distinct from source_total then
    raise exception 'Inventory capture evidence does not match the source counter';
  end if;
  if eva_compact.capacity()->>'state'='stop' then raise exception 'Capacity stop'; end if;
  if exists(select from eva_sync.sync_runs where company_id=c and source='inventory' and status='running') then
    raise exception 'Inventory staging is active';
  end if;

  select expected_headers into strict headers from eva_sync.sync_sources where source='inventory';
  if exists(select from jsonb_array_elements(rows) x where jsonb_typeof(x)<>'object') then
    raise exception 'Invalid inventory row';
  end if;
  if exists(select from jsonb_array_elements(rows) x where not (x ?& headers)
      or nullif(btrim(x->>'item_id'),'') is null
      or exists(select from jsonb_each(x) e where jsonb_typeof(e.value)<>'string' or not(e.key=any(headers)))) then
    raise exception 'Invalid inventory schema or key';
  end if;
  create temporary table pg_temp.ev_inventory_input on commit drop as
    select btrim(x->>'item_id') item_id,btrim(x->>'location_id') location_id,
      sha256(convert_to(x::text,'UTF8')) fingerprint,x payload
    from jsonb_array_elements(rows) x;
  alter table pg_temp.ev_inventory_input add primary key(item_id,location_id);
  analyze pg_temp.ev_inventory_input;
  select count(*),encode(sha256(convert_to(string_agg(
    jsonb_build_array(i.item_id,i.location_id,encode(i.fingerprint,'hex'))::text,
    E'\n' order by i.item_id collate "C",i.location_id collate "C"),'UTF8')),'hex')
  into input_count,coverage_hash from pg_temp.ev_inventory_input i;
  if input_count<>source_total then raise exception 'Incomplete inventory keys'; end if;

  select * into current_archive from private.eva_inventory_capture_archive a
    where (a.company_id,a.run_id)=(c,attempt);
  if found then
    if current_archive.opened_at<>opened or current_archive.source_total<>source_total
       or current_archive.source_sha256<>source_sha256 or current_archive.coverage_sha256<>coverage_hash then
      raise exception 'Inventory replay differs from the published capture';
    end if;
    select p.result into strict output from eva_sync.publication_history p
      where (p.company_id,p.source,p.run_id)=(c,'inventory',attempt);
    drop table pg_temp.ev_inventory_input;
    return output||jsonb_build_object('reused',true);
  end if;
  if opened<clock_timestamp()-interval '10 minutes'
    or exists(select from eva_sync.sync_runs r where r.company_id=c and r.source='inventory'
      and r.status in ('running','validated','published') and r.started_at>=opened) then
    raise exception 'Inventory capture is stale or superseded';
  end if;
  select * into current_archive from private.eva_inventory_capture_archive a
    where a.company_id=c order by a.opened_at desc limit 1;

  select count(*) filter(where v.company_id is null),
         count(*) filter(where v.company_id is not null and v.payload is distinct from i.payload)
    into inserted,modified
    from pg_temp.ev_inventory_input i left join eva_sync.inventory v
      on (v.company_id,v.item_id,v.location_id)=(c,i.item_id,i.location_id);
  select count(*) into missing from eva_sync.inventory v where v.company_id=c and not exists(
    select from pg_temp.ev_inventory_input i where (i.item_id,i.location_id)=(v.item_id,v.location_id));

  -- Archive each distinct payload once. The membership delta is sufficient to
  -- reconstruct each complete capture from its parent, including absences.
  insert into private.eva_inventory_payload_versions(company_id,fingerprint,payload)
    select c,i.fingerprint,i.payload from pg_temp.ev_inventory_input i where not exists(
      select from private.eva_inventory_payload_versions v where (v.company_id,v.fingerprint)=(c,i.fingerprint))
    on conflict do nothing;
  if exists(select from pg_temp.ev_inventory_input i join private.eva_inventory_payload_versions v
      on (v.company_id,v.fingerprint)=(c,i.fingerprint) where v.payload is distinct from i.payload) then
    raise exception 'Inventory archive hash collision';
  end if;
  select coalesce(jsonb_agg(jsonb_build_array(d.item_id,d.location_id,d.fingerprint)
    order by d.item_id collate "C",d.location_id collate "C"),'[]'::jsonb) into delta
  from (
    select i.item_id,i.location_id,encode(i.fingerprint,'hex') fingerprint from pg_temp.ev_inventory_input i
    left join private.eva_inventory_coverage v on (v.company_id,v.item_id,v.location_id)=(c,i.item_id,i.location_id)
    where v.fingerprint is distinct from i.fingerprint
    union all
    select v.item_id,v.location_id,null from private.eva_inventory_coverage v
    where v.company_id=c and not exists(select from pg_temp.ev_inventory_input i
      where (i.item_id,i.location_id)=(v.item_id,v.location_id))
  ) d;

  insert into eva_sync.sync_jobs(company_id,source,mode,status)
    values(c,'inventory','all','succeeded') returning id into job;
  insert into eva_sync.sync_runs(company_id,id,job_id,source,started_at,finished_at,status,
    expected_rows,received_rows,stage_manifest)
    values(c,attempt,job,'inventory',opened,clock_timestamp(),'validated',input_count,input_count,coverage_hash);
  insert into eva_sync.inventory as v(company_id,run_id,payload)
    select c,attempt,i.payload from pg_temp.ev_inventory_input i where not exists(
      select from eva_sync.inventory prior where (prior.company_id,prior.item_id,prior.location_id)=(c,i.item_id,i.location_id)
        and prior.payload=i.payload)
    on conflict(company_id,item_id,location_id) do update set run_id=excluded.run_id,payload=excluded.payload,
      updated_at=clock_timestamp() where v.payload is distinct from excluded.payload;
  get diagnostics changed=row_count;
  select count(*) into matched from pg_temp.ev_inventory_input i join eva_sync.inventory v
    on (v.company_id,v.item_id,v.location_id)=(c,i.item_id,i.location_id) and v.payload=i.payload;
  if changed<>inserted+modified or matched<>input_count then raise exception 'Inventory verification failed'; end if;
  delete from private.eva_inventory_coverage v where v.company_id=c and not exists(
    select from pg_temp.ev_inventory_input i where (i.item_id,i.location_id)=(v.item_id,v.location_id));
  insert into private.eva_inventory_coverage as v
    select c,i.item_id,i.location_id,i.fingerprint from pg_temp.ev_inventory_input i
    where not exists(select from private.eva_inventory_coverage prior
      where (prior.company_id,prior.item_id,prior.location_id,prior.fingerprint)=(c,i.item_id,i.location_id,i.fingerprint))
    on conflict(company_id,item_id,location_id) do update set fingerprint=excluded.fingerprint
    where v.fingerprint is distinct from excluded.fingerprint;
  insert into private.eva_inventory_capture_archive values(c,attempt,current_archive.run_id,opened,
    source_sha256,coverage_hash,source_total,delta);
  insert into eva_sync.sync_reconciliation values(c,attempt,'incremental_load_rows',input_count,matched,'matched');
  output:=jsonb_build_object('source','inventory','run_id',attempt,'rows',input_count,'new_rows',inserted,
    'modified_rows',modified,'unchanged_rows',input_count-changed,'missing_retained',missing,
    'provisional',true,'completeness_verified',false,'differential_archive',true);
  insert into eva_sync.publication_pilot(company_id,source,run_id,result) values(c,'inventory',attempt,output)
    on conflict(company_id,source) do update set run_id=excluded.run_id,result=excluded.result,published_at=clock_timestamp();
  drop table pg_temp.ev_inventory_input;
  if eva_compact.capacity()->>'state'='stop' then raise exception 'Capacity stop after inventory publication'; end if;
  return output;
end $$;
revoke all on function public.eva_inventory_publish_complete(uuid,uuid,uuid,timestamptz,integer,text,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.eva_inventory_publish_complete(uuid,uuid,uuid,timestamptz,integer,text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
