\set ON_ERROR_STOP on
begin;
set local lock_timeout='2s';
drop trigger eva_protect_delivery_correction on public.driver_delivery_results;
-- Keep the cancellation barrier and its audit when reverting the editing endpoints.
do $$
declare saved record;
begin
  for saved in select definition from private.eva_route_access_rollback
    where signature<>'private.eva_driver_route_matches(uuid,date,text,text,text,uuid)'
  loop execute saved.definition; end loop;
end $$;
drop function public.eva_driver_stop_card(uuid,date,text,text);
drop function public.eva_seller_delivery_day(uuid,date);
drop function public.eva_correct_delivery(uuid,date,text,text,text,text,text,uuid);
drop function private.eva_delivery_document_customer(uuid,jsonb);
drop function private.eva_protect_delivery_correction();
drop table private.eva_route_access_rollback;
commit;
