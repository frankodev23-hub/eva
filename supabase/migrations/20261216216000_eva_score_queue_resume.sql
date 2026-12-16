-- Keep outstanding work and the original queue time across a change of receipt.
-- No grant changes. The existing worker holds the lease and advisory lock.
begin;
set local lock_timeout='2s';
create table private.eva_queue_resume_backup as
 select pg_get_functiondef('private.eva_seed_financial(uuid,integer,uuid,timestamptz,date,date)'::regprocedure) original;
alter table private.eva_queue_resume_backup enable row level security;
revoke all on private.eva_queue_resume_backup from public,anon,authenticated,service_role;
alter table private.eva_intelligence_queue add column if not exists original_source_run_id uuid;

do $resume$
declare
 d text:=(select original from private.eva_queue_resume_backup);
 start_pos int:=strpos(d,'with superseded as (');
 end_pos int:=strpos(d,'), recent as materialized');
begin
 if start_pos=0 or end_pos<=start_pos or strpos(d,'delete from private.eva_intelligence_queue q')=0
    or strpos(d,'current_inputs is distinct from s.financial_inputs')=0
    or strpos(d,'on conflict do nothing')=0 then raise exception 'Unexpected seed contract'; end if;
 -- Production has one pending row per customer and policy. Never silently
 -- collapse an unexpected duplicate or mix policy versions.
 if exists(select from private.eva_intelligence_queue where model='financial' and processed_at is null
           group by company_id,policy_version,customer_id having count(*)>1)
 then raise exception 'Duplicate outstanding work requires review'; end if;
 execute left(d,start_pos-1)||$new$
 with superseded as (
   update private.eva_intelligence_queue q
   set original_source_run_id=coalesce(q.original_source_run_id,q.source_run_id),source_run_id=r
   where q.company_id=c and q.model='financial' and q.policy_version=v
     and q.source_run_id<>r and q.processed_at is null
   returning q.customer_id
 $new$||substr(d,end_pos);
end $resume$;
commit;
