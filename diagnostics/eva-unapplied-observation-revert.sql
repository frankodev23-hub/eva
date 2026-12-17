-- PR 79. A repeated unapplied payment receipt advances last_seen_run, not the financial change time.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
do $patch$
declare
 f regprocedure:='private.eva_balance_observation(uuid,text)'::regprocedure;
 d text:=replace(pg_get_functiondef(f),chr(13),'');
 needle text:=replace($n$and not exists(select from eva_sync.unapplied_payments a where a.company_id=c and a.customer_id=k and a.updated_at>published
      and (a.customer_id is distinct from a.payload->>'customer_id' or not exists
       (select from pg_catalog.pg_trigger where tgrelid='eva_sync.unapplied_payments'::regclass and tgname='ev_unapplied_audit' and tgenabled in ('O','A'))
       or exists(select from eva_sync.unapplied_payment_audit h where h.company_id=c and h.payment_id=a.payment_id and h.changed_at>published)))
    and not exists(select from eva_sync.unapplied_payment_audit h where h.company_id=c and h.changed_at>published
      and (h.previous_state->>'customer_id'=k or h.new_state->>'customer_id'=k))$n$,chr(13),'');
 replacement text:=replace($r$and not exists(select from eva_sync.unapplied_payments a where a.company_id=c and a.customer_id=k and a.updated_at>published)$r$,chr(13),'');
begin
 if strpos(d,replacement)>0 then return; end if;
 if strpos(d,needle)=0 then raise exception 'Unexpected observation reader';end if;
 execute replace(d,needle,replacement);
end $patch$;
commit;