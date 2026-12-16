begin;
set local lock_timeout='2s';
-- Apply before the joint activity rollback. Preserve queues and all score history.
do $rollback$
declare f text;
begin
 if (select count(*) from private.eva_coordination_rollback)<>4 then raise exception 'Missing original functions'; end if;
 for f in select definition from private.eva_coordination_rollback loop execute f; end loop;
end $rollback$;
drop function private.eva_seed_financial(uuid,int,uuid,timestamptz,date,date);
drop function private.eva_financial_inputs(uuid);
alter table private.eva_open_cert_schedule
 drop column financial_inputs,drop column financial_attempt,drop column seeded_run,
 drop column seeded_version,drop column seeded_day,drop column seeded_at;
drop table private.eva_coordination_rollback;
commit;
