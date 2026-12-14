\set ON_ERROR_STOP on
begin;
set local lock_timeout='2s';
select set_config('eva.workbook_batch', :'workbook_batch',true);
do $$
declare marker text:=current_setting('eva.workbook_batch'); edited integer;
begin
  if marker !~ '^[a-f0-9]{64}$' then raise exception 'Indica la huella SHA-256 del Excel'; end if;
  perform 1 from private.eva_customer_note_import a where a.batch=marker and a.reverted_at is null for update;
  if not found then raise exception 'Lote activo no encontrado'; end if;
  perform 1 from public.customer_eva_details d join private.eva_customer_note_import a
    on (d.company_id,d.customer_id)=(a.company_id,a.customer_id)
    where a.batch=marker and a.reverted_at is null for update of d;
  select count(*) into edited from private.eva_customer_note_import a left join public.customer_eva_details d
    on (d.company_id,d.customer_id)=(a.company_id,a.customer_id)
  where a.batch=marker and a.reverted_at is null and a.imported_discount is not null
    and d.discount_percent is distinct from a.imported_discount;
  if edited>0 then raise exception 'Existen % descuentos modificados después de importar. Se requiere revisión',edited; end if;
  update public.customer_eva_details d set discount_percent=a.old_discount
  from private.eva_customer_note_import a where a.batch=marker and a.reverted_at is null and a.imported_discount is not null
    and (d.company_id,d.customer_id)=(a.company_id,a.customer_id);
  delete from private.eva_customer_notes n using private.eva_customer_note_import a
    where a.batch=marker and a.reverted_at is null and n.origin='workbook' and n.batch=a.batch
    and (n.id,n.company_id,n.customer_id)=(a.note_id,a.company_id,a.customer_id);
  update private.eva_customer_note_import set reverted_at=clock_timestamp() where batch=marker and reverted_at is null;
end $$;
commit;
