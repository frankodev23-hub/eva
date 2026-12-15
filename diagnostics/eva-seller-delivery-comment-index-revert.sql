begin;
drop function if exists public.eva_seller_delivery_comment_index(uuid,date);
notify pgrst,'reload schema';
commit;
