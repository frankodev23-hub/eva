begin;
set local lock_timeout='2s';

create table private.eva_sales_encoder_rollback(signature regprocedure primary key,definition text not null);
revoke all on private.eva_sales_encoder_rollback from public,anon,authenticated,service_role;

do $migration$
declare
  original text := pg_get_functiondef('eva_compact.encode_staged_sales(uuid,bigint)'::regprocedure);
  header_start constant text := 'AS SELECT x.doc,x.line,x.p, jsonb_build_object(';
  line_start constant text := ' || jsonb_build_object(''amount'',';
  join_header constant text := 'JOIN eva_compact.sales_details_header h ON h.company_id=c AND h.doc=x.doc';
  first_at integer := strpos(original,header_start);
  line_at integer := strpos(original,line_start);
  header_expression text;
  patched text;
begin
  if first_at=0 or line_at<=first_at or strpos(original,join_header)=0 then
    raise exception 'Unexpected sales encoder definition';
  end if;
  header_expression:=substring(original from first_at+length('AS SELECT x.doc,x.line,x.p, ')
                                for line_at-first_at-length('AS SELECT x.doc,x.line,x.p, '));
  patched:=substring(original for first_at-1)
    || 'AS WITH decoded_headers AS MATERIALIZED ('
    || 'SELECT h.doc, ' || header_expression || ' AS decoded '
    || 'FROM pg_temp.ev_sales_documents d '
    || 'JOIN eva_compact.sales_details_header h ON h.company_id=c AND h.doc=d.doc'
    || ') SELECT x.doc,x.line,x.p, h.decoded'
    || substring(original from line_at);
  patched:=replace(patched,join_header,'JOIN decoded_headers h ON h.doc=x.doc');
  insert into private.eva_sales_encoder_rollback values('eva_compact.encode_staged_sales(uuid,bigint)',original);
  execute patched;
end
$migration$;

do $migration$
declare
  target constant regprocedure := 'eva_compact.apply_staged_sales(uuid,uuid,date,date,boolean,timestamptz,boolean)';
  original text := pg_get_functiondef(target);
  patched text;
  start_sql constant text := '  create temporary table ev_load_rows on commit drop as';
  end_sql constant text := '  select count(*) into input_count from pg_temp.ev_load_rows;';
  first_at integer := strpos(original,start_sql);
  end_at integer := strpos(original,end_sql);
begin
  if first_at=0 or end_at<=first_at
      or strpos(original,'min(eva_sync.ev_modified(p->>''last_modified_at'')) modified')=0 then
    raise exception 'Unexpected sales apply definition';
  end if;
  patched:=substring(original for first_at-1) || $sql$
  create temporary table ev_load_rows on commit drop as
    with source_rows as materialized (
      select payload p from eva_sync.staging_rows where company_id=c and run_id=r
    ), raw_dates as (
      select p->>'transaction_date' raw from source_rows
      union
      select p->>'last_modified_at' from source_rows
    ), parsed as materialized (
      select raw,eva_sync.ev_modified(raw) stamp from raw_dates
    )
    select s.p,(s.p->>'internal_id')::bigint doc,(s.p->>'line_unique_key')::bigint line,
           sale.stamp::date parsed_sale_day, changed.stamp parsed_modified
    from source_rows s
    left join parsed sale on sale.raw=s.p->>'transaction_date'
    left join parsed changed on changed.raw=s.p->>'last_modified_at';
$sql$ || substring(original from end_at);
  patched:=replace(patched,'eva_sync.ev_modified(p->>''transaction_date'')::date','parsed_sale_day');
  patched:=replace(patched,'eva_sync.ev_modified(p->>''transaction_date'') is null','parsed_sale_day is null');
  patched:=replace(patched,'eva_sync.ev_modified(p->>''last_modified_at'')','parsed_modified');
  insert into private.eva_sales_encoder_rollback values(target,original);
  execute patched;
end
$migration$;
commit;
