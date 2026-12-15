-- Run with psql -v verified_run=<id> after accepting a new, fresh production receipt.
begin;
set local lock_timeout='3s';
select set_config('eva.activation_verified_run', :'verified_run', true);
do $$
declare
  company constant uuid:='32a84624-e9e4-45da-af42-e9446f8f45a9';
  target_run uuid:=current_setting('eva.activation_verified_run')::uuid;
  rules jsonb;
begin
  select p.rules into strict rules from private.eva_intelligence_policies p
  where (p.company_id,p.model,p.version)=(company,'financial',2) and p.approved_at is null for update;
  if rules->>'minimum_documents' is distinct from '5' or rules->>'minimum_coverage' is distinct from '35'
    or not exists(select from private.eva_score_policy p where p.version=1
       and p.settings->'factors'=rules->'factors') then
    raise exception 'Financial policy differs from the approved reference';
  end if;
  if not exists (
    select from private.eva_open_cert_attempts a join eva_sync.publication_pilot p
      on (p.company_id,p.source,p.run_id,p.published_at)=(a.company_id,'openInvoices',a.run_id,a.published_at)
    where (a.company_id,a.run_id)=(company,target_run)
      and a.published_at between statement_timestamp()-interval '48 hours' and statement_timestamp()
      and a.finished_at is not null and jsonb_array_length(a.evidence)=4
      and a.evidence#>>'{0,report}'='2895' and a.evidence#>>'{3,report}'='2895'
      and jsonb_array_length(a.documentary_fingerprints)=4
      and private.eva_documentary_absences_resolved(company,a.run_id,a.published_at,p.result,a.protected_documents)
      and (a.reasons=array['independent_attestation_pending'] or
           (a.certified_at is not null and a.attestation is not null))
  ) then raise exception 'The named publication is not eligible for evaluation'; end if;
  if exists(select from private.eva_intelligence_snapshots
      where (company_id,model,policy_version)=(company,'financial',2)) then
    raise exception 'Initial activation requires an empty v2 snapshot set';
  end if;
  update private.eva_intelligence_policies p set approved_at=clock_timestamp()
  where (p.company_id,p.model,p.version)=(company,'financial',2);
end $$;
commit;
