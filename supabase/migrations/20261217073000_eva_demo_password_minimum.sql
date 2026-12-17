-- Change only the shared create/reset validation; preserve the function ACL.
begin;
set local lock_timeout='2s';
do $patch$
declare
 f regprocedure := 'public.eva_demo_manage(uuid,text,uuid,text,text,text,timestamptz)'::regprocedure;
 d text := pg_get_functiondef(f);
 old_rule text := $old$char_length(secret)<12 or octet_length(secret)>72 then raise exception 'Contraseña no válida'$old$;
 new_rule text := $new$char_length(secret)<8 or octet_length(secret)>72 then raise exception 'La contraseña debe tener al menos 8 caracteres y como máximo 72 bytes.'$new$;
begin
 if strpos(d,new_rule)>0 then return; end if;
 if strpos(d,old_rule)=0 or (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid=f)<>'d16ea78503fb966a496757a337d35c4b' then
  raise exception 'Definición inesperada de eva_demo_manage';
 end if;
 execute replace(d,old_rule,new_rule);
end $patch$;
commit;
