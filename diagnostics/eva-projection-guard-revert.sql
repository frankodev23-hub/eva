begin;
set local search_path='';
set local lock_timeout='2s';
do $restore$
declare f regprocedure:='public.eva_score_preview_refresh(uuid,uuid)'::regprocedure; r record;
begin
 select * into r from private.eva_projection_guard_contract where signature=f::text;
 if not found then return; end if;
 if md5(replace(pg_get_functiondef(f),chr(13),''))<>r.fingerprint then raise exception 'Worker drift'; end if;
 execute r.original;
 delete from private.eva_projection_guard_contract where signature=f::text;
end $restore$;
drop trigger if exists eva_projection_changed on private.eva_behavior_cache;
drop function if exists private.eva_projection_changed();
drop function if exists private.eva_projection_guard(uuid,timestamptz,jsonb,boolean);
-- Keep all historical incidents and reader fingerprints.
commit;