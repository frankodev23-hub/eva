begin;
set local lock_timeout = '2s';
do $$
declare
  signature regprocedure;
  definition text;
  guard constant text := $guard$if target_source = 'inventory' and eva_compact.capacity()->>'state' = 'stop' then
    raise exception 'Capacity stop';
  end if;$guard$;
begin
  foreach signature in array array[
    'public.ev_recovery_window(uuid,text)'::regprocedure,
    'public.ev_stage_begin(uuid,text,text,integer,text)'::regprocedure
  ] loop
    definition := pg_get_functiondef(signature);
    if strpos(definition,guard)=0 then raise exception 'Guard not found in %', signature; end if;
    execute replace(definition,E'\n  '||guard,'');
  end loop;
end
$$;
notify pgrst,'reload schema';
commit;
