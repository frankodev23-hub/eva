begin;
-- This additive proposal exposes no writers or RPC. Archive any collected evidence before reverting.
do $$
begin
  if exists(select from private.eva_open_invoice_observations) then
    raise exception 'Retain audit evidence before removing the proposed tables';
  end if;
end $$;
drop table private.eva_open_invoice_assessments,private.eva_open_invoice_manifests,private.eva_open_invoice_observations;
commit;
