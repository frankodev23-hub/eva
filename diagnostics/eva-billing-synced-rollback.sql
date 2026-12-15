\set ON_ERROR_STOP on
begin;
set local lock_timeout='2s';
do $$
declare entry record;
begin
  for entry in select definition from private.eva_billing_synced_rollback loop
    execute entry.definition;
  end loop;
end $$;
drop function private.eva_billing_synced_invoice(uuid,text,jsonb,date);
drop table private.eva_billing_synced_rollback;
commit;
