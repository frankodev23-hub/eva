begin;
set local lock_timeout='2s';
-- Disable the new entry point while retaining every archived payload and
-- membership delta. Existing inventory publication remains available.
drop function public.eva_inventory_publish_complete(uuid,uuid,uuid,timestamptz,integer,text,jsonb);
notify pgrst,'reload schema';
commit;
