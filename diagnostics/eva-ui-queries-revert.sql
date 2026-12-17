begin;
set local lock_timeout='2s';
set local search_path='';
do $undo$
declare r record;
begin
 for r in select * from private.eva_ui205_restore loop
  if r.installed<>md5(pg_get_functiondef(r.signature::regprocedure)) then raise exception 'Drift %',r.signature;end if;
  execute r.original;
 end loop;
end $undo$;
drop function if exists public.eva_receivables_slice(uuid,text,boolean);
drop function if exists public.eva_seller_payment_scores(uuid,text[]);
update private.eva_projection_guard_contract set fingerprint=md5(replace(pg_get_functiondef(signature::regprocedure),chr(13),'')) where signature='public.eva_receivables_portfolio(uuid)';
update private.eva_ui205_restore set installed=md5(pg_get_functiondef(signature::regprocedure));
notify pgrst,'reload schema';
commit;