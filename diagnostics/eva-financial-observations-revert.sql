begin;
drop function if exists public.eva_financial_observations(uuid,text[]);
notify pgrst,'reload schema';
commit;
