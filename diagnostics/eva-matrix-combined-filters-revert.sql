begin;
drop function public.eva_commercial_matrix_filtered(uuid,text,text,integer,text,jsonb);
notify pgrst,'reload schema';
commit;
