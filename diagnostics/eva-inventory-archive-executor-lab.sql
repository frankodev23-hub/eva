\set ON_ERROR_STOP on
create schema eva_sync;
create table eva_sync.sync_jobs(company_id uuid,id uuid,mode text,status text);
create table eva_sync.sync_runs(company_id uuid,id uuid,job_id uuid,source text,status text,stage_manifest text,started_at timestamptz,finished_at timestamptz,expected_rows int,received_rows int);
create table eva_sync.publication_pilot(company_id uuid,source text,run_id uuid);
create table eva_sync.publication_history(company_id uuid,source text,run_id uuid);
create table eva_sync.sync_checkpoints(company_id uuid,run_id uuid);
create table eva_sync.sync_reconciliation(company_id uuid,run_id uuid,metric text,status text,expected int,observed int);
create table eva_sync.staging_rows(company_id uuid,run_id uuid,batch_no int,row_key jsonb,payload jsonb);
create table eva_sync.inventory(company_id uuid,item_id text,location_id text,payload jsonb,run_id uuid);
create table eva_sync.maintenance_history(started_at timestamptz,finished_at timestamptz,duration_ms bigint,status text,candidates int,removed_rows int,details jsonb,errors jsonb,expired_records int);
\ir ../supabase/migrations/20261216196000_eva_inventory_archive_executor.sql
\ir eva-inventory-archive-executor-verify.sql

create role eva_inv_archive_lab login in role eva_inventory_archive_executor;
insert into eva_archive.company_access values('eva_inv_archive_lab','00000000-0000-0000-0000-000000000001');
insert into eva_sync.sync_jobs values('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000011','all','succeeded');
insert into eva_sync.sync_runs values
 ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000021','00000000-0000-0000-0000-000000000011','inventory','validated','original',now()-interval '3 hours',now()-interval '2 hours',1,1),
 ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000022','00000000-0000-0000-0000-000000000011','inventory','validated','new',now()-interval '2 hours',now()-interval '1 hour',1,1);
insert into eva_sync.publication_pilot values('00000000-0000-0000-0000-000000000001','inventory','00000000-0000-0000-0000-000000000022');
insert into eva_sync.publication_history values('00000000-0000-0000-0000-000000000001','inventory','00000000-0000-0000-0000-000000000021');
insert into eva_sync.sync_reconciliation values('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000021','incremental_load_rows','matched',1,1);
insert into eva_sync.staging_rows values('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000021',1,'["item","location"]','{"qty":2}');
insert into eva_sync.inventory values('00000000-0000-0000-0000-000000000001','item','location','{"qty":2}','00000000-0000-0000-0000-000000000022');
set session authorization eva_inv_archive_lab;
do $$
declare
  c constant uuid := '00000000-0000-0000-0000-000000000001';
  r constant uuid := '00000000-0000-0000-0000-000000000021';
  digest text;
begin
  begin
    perform eva_archive.candidates('00000000-0000-0000-0000-000000000002');
    raise exception 'Foreign company was accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform eva_archive.export_rows(c,'00000000-0000-0000-0000-000000000022');
    raise exception 'Current publication was exportable';
  exception when insufficient_privilege then null; end;
  begin
    perform eva_archive.retire(c,r,repeat('0',64));
    raise exception 'Invalid checksum was accepted';
  exception when raise_exception then
    if sqlerrm <> 'Archive does not match complete inventory staging' then raise; end if;
  end;
  select encode(sha256(convert_to(line||E'\n','UTF8')),'hex') into strict digest
    from eva_archive.export_rows(c,r) line;
  if eva_archive.retire(c,r,digest)<>1 then raise exception 'Expected archived payload'; end if;
end $$;
reset session authorization;
do $$
begin
  if (select count(*) from eva_sync.maintenance_history)<>1
    or (select count(*) from eva_sync.sync_runs)<>2
    or (select count(*) from eva_sync.inventory)<>1
    or exists(select from eva_sync.staging_rows)
  then raise exception 'Archive did not preserve publication evidence'; end if;
end $$;
drop role eva_inv_archive_lab;
\ir eva-inventory-archive-executor-revert.sql
