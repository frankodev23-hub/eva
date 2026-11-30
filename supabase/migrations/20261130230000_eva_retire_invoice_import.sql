begin;

-- Preserve the historical tables while removing the obsolete invoice upload entry point.
revoke execute on function public.import_billing_invoices(uuid, jsonb, boolean)
  from public, anon, authenticated;

commit;
