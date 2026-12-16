begin;
set local lock_timeout='2s';

create table private.eva_sales_batch_jobs (
  company_id uuid not null,
  run_id uuid not null,
  manifest text not null,
  expected_rows integer not null check(expected_rows between 1 and 29999),
  prepared_rows integer not null default 0,
  last_doc bigint not null default 0,
  line_budget integer not null default 3000,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (company_id,run_id)
);
create table private.eva_sales_batch_documents (
  company_id uuid not null,
  run_id uuid not null,
  doc bigint not null,
  line_count integer not null,
  fingerprint text not null,
  header_row eva_compact.sales_details_header,
  primary key(company_id,run_id,doc),
  foreign key(company_id,run_id) references private.eva_sales_batch_jobs on delete cascade
);
create table private.eva_sales_batch_lines (
  company_id uuid not null,
  run_id uuid not null,
  doc bigint not null,
  line bigint not null,
  line_row eva_compact.sales_details_line not null,
  override_row eva_compact.sales_details_override,
  primary key(company_id,run_id,doc,line),
  foreign key(company_id,run_id,doc) references private.eva_sales_batch_documents on delete cascade
);
create table private.eva_sales_batch_rollback(definition text not null);
revoke all on private.eva_sales_batch_jobs,private.eva_sales_batch_documents,
  private.eva_sales_batch_lines,private.eva_sales_batch_rollback from public,anon,authenticated,service_role;

do $install$
declare
  original text := pg_get_functiondef('eva_compact.encode_staged_sales(uuid,bigint)'::regprocedure);
  patched text;
begin
  if strpos(original,'decoded_headers AS MATERIALIZED')=0 then
    raise exception 'Install the verified sales encoder optimization first';
  end if;
  patched := replace(original,'FUNCTION eva_compact.encode_staged_sales(','FUNCTION private.eva_encode_sales_batch(');
  patched := replace(patched,'eva_compact.sales_details_header','pg_temp.ev_batch_header');
  patched := replace(patched,'eva_compact.sales_details_line','pg_temp.ev_batch_line');
  patched := replace(patched,'eva_compact.sales_details_override','pg_temp.ev_batch_override');
  execute patched;
end
$install$;
revoke all on function private.eva_encode_sales_batch(uuid,bigint) from public,anon,authenticated,service_role;

create function public.eva_sales_prepare_batch(c uuid,h uuid,r uuid,cursor_doc bigint default 0,line_cap integer default 5000)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare
  capture eva_sync.sync_runs%rowtype;
  job private.eva_sales_batch_jobs%rowtype;
  added integer;
  last_prepared bigint;
  started timestamptz := clock_timestamp();
  elapsed_ms numeric;
  cap integer;
begin
  if line_cap is null or line_cap not between 100 and 5000 then raise invalid_parameter_value; end if;
  perform public.ev_stage_authorize(c);
  perform 1 from eva_sync.scheduler_pilot
    where company_id=c and lease_id=h and expires_at>clock_timestamp() for update;
  if not found then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(816203001);
  if eva_compact.capacity()->>'state'='stop' then raise exception 'Capacity stop'; end if;
  select * into strict capture from eva_sync.sync_runs where (company_id,id)=(c,r)
    and source='salesDetails' and status='validated' and stage_manifest is not null
    and expected_rows=received_rows and expected_rows between 1 and 29999
    and started_at>clock_timestamp()-interval '10 minutes' for update;
  if exists(select from private.eva_sales_batch_jobs b where b.company_id=c and b.run_id<>r) then
    -- Reclaim only this company's expired preparation. Original staging and
    -- its manifest remain available to existing retention/recovery procedures.
    delete from private.eva_sales_batch_jobs b where b.company_id=c and b.run_id<>r
      and b.updated_at<clock_timestamp()-interval '10 minutes';
    if exists(select from private.eva_sales_batch_jobs b where b.company_id=c and b.run_id<>r) then
      raise exception 'A sales preparation is already active';
    end if;
  end if;
  insert into private.eva_sales_batch_jobs(company_id,run_id,manifest,expected_rows)
  values(c,r,capture.stage_manifest,capture.expected_rows) on conflict do nothing;
  select * into strict job from private.eva_sales_batch_jobs where (company_id,run_id)=(c,r) for update;
  if job.manifest<>capture.stage_manifest or job.expected_rows<>capture.expected_rows then
    raise exception 'Sales batch manifest changed';
  end if;
  if job.last_doc is distinct from cursor_doc or job.prepared_rows=job.expected_rows then
    return jsonb_build_object('cursor',job.last_doc,'prepared',job.prepared_rows,'total',job.expected_rows,
      'ready',job.prepared_rows=job.expected_rows);
  end if;
  cap:=least(job.line_budget,line_cap);

  create temporary table pg_temp.ev_sales_documents on commit drop as
    with counts as (
      select (payload->>'internal_id')::bigint doc,count(*)::integer lines
      from eva_sync.staging_rows where (company_id,run_id)=(c,r)
        and (payload->>'internal_id')::bigint>job.last_doc group by 1
    ), ranked as (
      select *,sum(lines) over(order by doc) accumulated,row_number() over(order by doc) ordinal from counts
    ) select doc from ranked where accumulated<=cap or ordinal=1;
  create temporary table pg_temp.ev_load_rows on commit drop as
    select s.payload p,d.doc,(s.payload->>'line_unique_key')::bigint line
    from eva_sync.staging_rows s join pg_temp.ev_sales_documents d on d.doc=(s.payload->>'internal_id')::bigint
    where (s.company_id,s.run_id)=(c,r);
  alter table pg_temp.ev_load_rows add primary key(doc,line);
  select count(*),max(doc) into added,last_prepared from pg_temp.ev_load_rows;
  if added=0 or job.prepared_rows+added>job.expected_rows then raise exception 'Incomplete sales batch coverage'; end if;
  create temporary table pg_temp.ev_batch_header (like eva_compact.sales_details_header including indexes) on commit drop;
  create temporary table pg_temp.ev_batch_line (like eva_compact.sales_details_line including indexes) on commit drop;
  create temporary table pg_temp.ev_batch_override (like eva_compact.sales_details_override including indexes) on commit drop;
  analyze pg_temp.ev_load_rows;
  analyze pg_temp.ev_sales_documents;
  perform private.eva_encode_sales_batch(c,added);

  insert into private.eva_sales_batch_documents
    select c,r,x.doc,count(*)::integer,md5(string_agg(x.p::text,E'\n' order by x.line)),
      jsonb_populate_record(null::eva_compact.sales_details_header,to_jsonb(e))
    from pg_temp.ev_load_rows x join pg_temp.ev_batch_header e on e.doc=x.doc
    group by x.doc,e;
  insert into private.eva_sales_batch_lines
    select c,r,l.doc,l.line,
      jsonb_populate_record(null::eva_compact.sales_details_line,to_jsonb(l)),
      case when o.doc is not null then jsonb_populate_record(null::eva_compact.sales_details_override,to_jsonb(o)) end
    from pg_temp.ev_batch_line l left join pg_temp.ev_batch_override o using(company_id,doc,line);
  drop table pg_temp.ev_load_rows,pg_temp.ev_sales_documents,
    pg_temp.ev_batch_header,pg_temp.ev_batch_line,pg_temp.ev_batch_override;
  elapsed_ms:=greatest(1,extract(epoch from clock_timestamp()-started)*1000);
  update private.eva_sales_batch_jobs b
    set last_doc=last_prepared,prepared_rows=b.prepared_rows+added,updated_at=clock_timestamp(),
        line_budget=greatest(100,least(5000,floor(added*3500/elapsed_ms),cap*2))::integer
    where (b.company_id,b.run_id)=(c,r) returning * into job;
  if eva_compact.capacity()->>'state'='stop' then raise exception 'Capacity stop after sales preparation'; end if;
  return jsonb_build_object('cursor',job.last_doc,'prepared',job.prepared_rows,'total',job.expected_rows,
    'ready',job.prepared_rows=job.expected_rows,'elapsedMs',round(elapsed_ms));
end $$;
revoke all on function public.eva_sales_prepare_batch(uuid,uuid,uuid,bigint,integer) from public,anon,authenticated,service_role;
grant execute on function public.eva_sales_prepare_batch(uuid,uuid,uuid,bigint,integer) to authenticated;

create function private.eva_finish_sales_batch(c uuid,r uuid,manifest text,accepted bigint)
returns boolean language plpgsql set search_path='' as $$
declare
  job private.eva_sales_batch_jobs%rowtype;
  written bigint;
begin
  select * into job from private.eva_sales_batch_jobs where (company_id,run_id)=(c,r) for update;
  if not found then return false; end if;
  if job.prepared_rows<>job.expected_rows or job.manifest<>manifest
     or exists(select from pg_temp.ev_sales_documents d
       left join private.eva_sales_batch_documents p on (p.company_id,p.run_id,p.doc)=(c,r,d.doc)
       where p.fingerprint is distinct from d.fingerprint) then
    raise exception 'Incomplete or changed sales batch coverage';
  end if;
  insert into eva_compact.sales_details_header
    select (p.header_row).* from private.eva_sales_batch_documents p
    join pg_temp.ev_sales_documents d on d.doc=p.doc where (p.company_id,p.run_id)=(c,r);
  insert into eva_compact.sales_details_line
    select (p.line_row).* from private.eva_sales_batch_lines p
    join pg_temp.ev_load_rows d on (d.doc,d.line)=(p.doc,p.line) where (p.company_id,p.run_id)=(c,r);
  get diagnostics written=row_count;
  if written<>accepted then raise exception 'Incomplete prepared sales lines'; end if;
  insert into eva_compact.sales_details_override
    select (p.override_row).* from private.eva_sales_batch_lines p
    join pg_temp.ev_load_rows d on (d.doc,d.line)=(p.doc,p.line) where (p.company_id,p.run_id)=(c,r)
      and (p.override_row).doc is not null;
  delete from private.eva_sales_batch_jobs where (company_id,run_id)=(c,r);
  return true;
end $$;
revoke all on function private.eva_finish_sales_batch(uuid,uuid,text,bigint) from public,anon,authenticated,service_role;

do $install$
declare
  original text := pg_get_functiondef('public.eva_sales_live_publish(uuid,uuid,uuid,date,timestamptz,uuid[])'::regprocedure);
  patched text;
  anchor constant text := '), documents as (';
  source constant text := '    from eva_sync.staging_rows s where s.company_id=target_company and s.run_id=target_run';
begin
  if strpos(original,'corroborated as materialized')=0 or strpos(original,source)=0
    or strpos(original,anchor)=0 then raise exception 'Unexpected sales confirmation definition'; end if;
  patched:=replace(original,anchor,$new$), captured_keys as materialized (
    select (s.payload->>'internal_id')::bigint doc,s.payload->>'line_unique_key' line
    from eva_sync.staging_rows s where s.company_id=target_company and s.run_id=target_run
  ), missing_keys as materialized (
    select distinct l.doc
    from (select distinct k.doc from captured_keys k) d
    join eva_compact.sales_details_line l on (l.company_id,l.doc)=(target_company,d.doc)
    where not exists(select from captured_keys k where k.doc=l.doc and k.line=l.line::text)
  ), documents as ($new$);
  -- Join only the documents for which the confirmation can change the outcome.
  patched:=replace(patched,source||chr(10)||'    group by 1',source
    ||chr(10)||'      and (s.payload->>''internal_id'')::bigint in (select m.doc from missing_keys m)'
    ||chr(10)||'    group by 1');
  if strpos(patched,'in (select m.doc from missing_keys m)')=0 then
    raise exception 'Could not bind confirmation to documents with missing keys';
  end if;
  insert into private.eva_sales_batch_rollback values(original);
  execute patched;
end
$install$;

do $install$
declare
  original text := pg_get_functiondef('eva_compact.apply_staged_sales(uuid,uuid,date,date,boolean,timestamptz,boolean)'::regprocedure);
  anchor constant text := '  if accepted_lines>0 then perform eva_compact.encode_staged_sales(c,accepted_lines); end if;';
begin
  if strpos(original,anchor)=0 or strpos(original,'parsed_sale_day')=0 then raise exception 'Unexpected sales apply definition'; end if;
  insert into private.eva_sales_batch_rollback values(original);
  execute replace(original,anchor,$new$
  if not commercial or not private.eva_finish_sales_batch(c,r,capture.stage_manifest,accepted_lines) then
    if accepted_lines>0 then perform eva_compact.encode_staged_sales(c,accepted_lines); end if;
  end if;$new$);
end
$install$;
notify pgrst,'reload schema';
commit;
