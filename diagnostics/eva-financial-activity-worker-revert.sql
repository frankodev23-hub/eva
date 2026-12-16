begin;
do $rollback$
declare original text;
begin
  for original in select definition from private.eva_financial_activity_rollback loop
    execute original;
  end loop;
end
$rollback$;
update private.eva_intelligence_policies set approved_at=null
where model='financial' and version=3;
update private.eva_score_current c
set policy_version=b.policy_version,evaluated_at=b.evaluated_at,metrics=b.metrics
from private.eva_financial_activity_previous b
where (c.company_id,c.customer_id)=(b.company_id,b.customer_id)
  and c.policy_version=3 and b.policy_version is not null;
delete from private.eva_score_current c using private.eva_financial_activity_previous b
where (c.company_id,c.customer_id)=(b.company_id,b.customer_id)
  and c.policy_version=3 and b.policy_version is null;
notify pgrst,'reload schema';
commit;
