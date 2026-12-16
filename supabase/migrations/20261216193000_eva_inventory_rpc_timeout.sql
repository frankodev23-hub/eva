begin;
set local lock_timeout='2s';
do $verify$
declare
  target constant regprocedure := 'public.eva_inventory_publish_complete(uuid,uuid,uuid,timestamptz,integer,text,jsonb)';
begin
  if exists(select from pg_proc p cross join lateral unnest(p.proconfig) s
      where p.oid=target and s like 'statement_timeout=%')
     or position('Capacity stop after inventory publication' in pg_get_functiondef(target))=0
     or has_function_privilege('anon',target,'EXECUTE') then
    raise exception 'Unexpected inventory publication configuration';
  end if;
end
$verify$;
alter function public.eva_inventory_publish_complete(uuid,uuid,uuid,timestamptz,integer,text,jsonb)
  set statement_timeout='18s';
notify pgrst,'reload schema';
notify pgrst,'reload config';
commit;
