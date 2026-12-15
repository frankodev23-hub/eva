begin;
-- Disable the new endpoints. Keep review decisions, notes and evidence in private storage.
drop function public.eva_save_route_driver_report(uuid,date,text,text,timestamptz,jsonb,uuid),
  public.eva_route_driver_metadata(uuid,date,text,text),
  public.eva_route_review_customer(uuid,date,text,text[]),public.eva_route_review_history(uuid,date,text,text),
  public.eva_add_route_comment(uuid,date,text,text,text,jsonb,uuid),public.eva_route_comment_file(uuid,uuid,integer),
  public.eva_route_comment_list(uuid,date,text,text),public.eva_save_route_reviews(uuid,jsonb,uuid),
  public.eva_route_review_page(uuid,date,date,jsonb,integer);
drop function private.eva_route_comment_read(uuid,date,text,text,text,text),private.eva_route_review_rows(uuid,date,date,text,text);
notify pgrst,'reload schema';
commit;
