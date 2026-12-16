begin;
do $$
declare saved text;
begin
  for saved in select definition from private.eva_financial_period_rollback loop execute saved; end loop;
end $$;
drop table private.eva_financial_period_rollback;
drop function private.eva_score_v2_before_rolling(uuid,uuid,integer);
drop function private.eva_financial_period_at(uuid,timestamptz);
drop table private.eva_financial_company_timezone;
update private.eva_201_release_gates set rolling_year=false,verified_history=false,extra_receipts=false;
commit;
