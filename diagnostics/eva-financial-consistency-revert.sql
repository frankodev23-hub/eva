-- Only for the EVA 2.0.4 financial consistency hotfix. No ledger changes.
begin;
set local lock_timeout='2s';
do $rollback$
declare r record;
begin
 if to_regclass('private.eva_consistency_rollback') is null then return;end if;
 for r in select * from private.eva_consistency_rollback loop
   if md5(replace(pg_get_functiondef(r.signature::regprocedure),chr(13),'')) is distinct from r.installed
   then raise exception 'Drift %, aborting',r.signature;end if;
   execute r.prior;
 end loop;
 alter table private.eva_consistency_rollback rename to eva_consistency_reverted_0510;
end $rollback$;
drop function if exists public.eva_financial_revision(uuid);
drop function if exists private.eva_search_fields(uuid,text,jsonb);
drop function if exists private.eva_open_matches(uuid,text,text,numeric);
drop function if exists private.eva_balance_observation(uuid,text);
notify pgrst,'reload schema';
commit;
