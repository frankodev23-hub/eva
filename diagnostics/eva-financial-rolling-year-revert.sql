begin;
do $$
declare saved text;
begin
  for saved in select definition from private.eva_financial_period_rollback loop execute saved; end loop;
end $$;
drop table private.eva_financial_period_rollback;
drop function private.eva_financial_period_at(uuid,timestamptz);
drop table private.eva_financial_company_timezone;
commit;
