begin;
drop function public.eva_commercial_factors(uuid,text,timestamptz,integer);
notify pgrst,'reload schema';
commit;
