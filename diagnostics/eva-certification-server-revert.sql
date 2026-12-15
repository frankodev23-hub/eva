begin;
drop function public.eva_open_cert_status(uuid,boolean),public.eva_open_cert_score_step(uuid,uuid),public.eva_open_cert_attest(uuid,uuid,jsonb),public.eva_open_cert_attestation_queue(),
 public.eva_open_cert_submit(uuid,uuid,uuid,jsonb),public.eva_open_cert_claim(uuid,uuid);
drop function private.eva_open_cert_lease(uuid,uuid),private.eva_open_cert_cad(uuid),private.eva_open_cert_rows(uuid,uuid);
-- Preserve the immutable review evidence and snapshots. Remove only the active certification marker.
update eva_sync.publication_pilot p set result=(p.result-'certificate')||'{"completeness_verified":false}'::jsonb
 from private.eva_open_cert_attempts a where (p.company_id,p.run_id)=(a.company_id,a.run_id)
 and p.source='openInvoices' and p.result->>'certificate'=a.id::text;
update private.eva_score_current s set metrics=s.metrics||'{"score":null,"confidence":0,"verified":false}'::jsonb
from private.eva_open_cert_attempts a where a.certified_at is not null and s.company_id=a.company_id
 and (s.metrics->>'capture_at')::timestamptz=a.published_at;
notify pgrst,'reload schema';
commit;
