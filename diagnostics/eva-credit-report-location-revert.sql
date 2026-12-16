begin;
do $rollback$
declare original text;
begin
 select definition into strict original from private.eva_credit_location_rollback;
 execute original;
end
$rollback$;
notify pgrst,'reload schema';
commit;
