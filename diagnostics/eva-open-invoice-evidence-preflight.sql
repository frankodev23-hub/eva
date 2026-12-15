begin read only;
do $$
begin
  if to_regclass('eva_sync.sync_runs') is null or to_regclass('eva_sync.publication_history') is null then
    raise exception 'Missing published capture infrastructure';
  end if;
  if to_regclass('private.eva_open_invoice_observations') is not null
    or to_regclass('private.eva_open_invoice_manifests') is not null
    or to_regclass('private.eva_open_invoice_assessments') is not null then
    raise exception 'Evidence storage already exists';
  end if;
end $$;
rollback;
