begin;
set local lock_timeout='2s';
drop function public.eva_midway_status(uuid,date,text);
do $rollback$
declare original text;
begin
 select definition into strict original from private.eva_midway_report_rollback;
 execute original;
end $rollback$;
notify pgrst,'reload schema';
commit;
