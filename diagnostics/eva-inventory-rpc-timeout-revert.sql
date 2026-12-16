begin;
set local lock_timeout='2s';
alter function public.eva_inventory_publish_complete(uuid,uuid,uuid,timestamptz,integer,text,jsonb)
  reset statement_timeout;
notify pgrst,'reload schema';
notify pgrst,'reload config';
commit;
