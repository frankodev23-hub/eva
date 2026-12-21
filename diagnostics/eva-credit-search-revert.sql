-- Restore the prior application deploy first. Preserve all drafts, audits and saved settings.
begin;
set local lock_timeout='1500ms';
do $restore$
declare src text;
begin
 if (select count(*) from private.eva_90_prior)<>8 then raise exception 'Unexpected baseline'; end if;
 for src in select definition from private.eva_90_prior loop execute src; end loop;
end $restore$;
drop trigger eva_credit_audit on public.credit_drafts;
drop function private.eva_audit_credit_prices();
drop function public.eva_credit_items(uuid,text[],text,text[]),eva_demo_reads.eva_credit_items(uuid,uuid,text[],text,text[]);
drop function public.credit_customer_choices(uuid,text,integer),eva_demo_reads.credit_customer_choices(uuid,uuid,text,integer);
drop index public.customers_credit_key,eva_sync.eva_credit_po_partial;
drop function private.credit_key(text,jsonb);
alter table private.eva_90_prior rename to eva_90_prior_reverted;
notify pgrst,'reload schema';
commit;
