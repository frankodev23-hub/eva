\set ON_ERROR_STOP on
begin;
set local lock_timeout='2s';
do $$
declare ddl text;
begin
  select definition into strict ddl from private.eva_delivery_operating_card_rollback
    where signature='public.eva_driver_stop_card(uuid,date,text,text)';
  execute ddl;
end $$;
drop function public.eva_seller_delivery_progress(uuid,date);
drop table private.eva_delivery_operating_card_rollback;
commit;
