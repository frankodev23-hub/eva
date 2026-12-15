begin;
drop function public.eva_remove_planned_sales_visit(uuid,date,uuid);
notify pgrst,'reload schema';
commit;