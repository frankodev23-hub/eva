begin;
-- Stop exposure while preserving reports, allocations, receipts and audit.
revoke execute on function public.eva_driver_extra_invoices(uuid,date,text,text),
  public.eva_report_driver_extra_receipt(uuid,date,text,text,uuid,jsonb),public.eva_extra_receipts_review_page(uuid,date),
  public.eva_review_extra_receipt(uuid,uuid,integer,text,text,jsonb),public.eva_extra_receipt_file(uuid,uuid),
  public.eva_driver_extra_receipts_summary(uuid,date,text)
from authenticated;
update private.eva_201_release_gates set extra_receipts=false;
drop trigger eva_guard_driver_existing_extra_receipt on public.driver_delivery_results;
notify pgrst,'reload schema';
commit;
