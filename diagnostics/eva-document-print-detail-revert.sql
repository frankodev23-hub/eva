begin;
set local lock_timeout='2s';
drop function public.eva_document_print_detail(uuid,text,text,text,text);
notify pgrst,'reload schema';
commit;
