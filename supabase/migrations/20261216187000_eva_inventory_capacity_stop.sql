begin;
set local lock_timeout = '2s';

-- Older workers request both RPCs. Check at each entry point, before opening
-- a NetSuite download or allocating another inventory staging run.
do $$
declare
  signature regprocedure;
  definition text;
  anchor constant text := 'perform public.ev_stage_authorize(target_company);';
  guard constant text := $guard$if target_source = 'inventory' and eva_compact.capacity()->>'state' = 'stop' then
    raise exception 'Capacity stop';
  end if;$guard$;
begin
  foreach signature in array array[
    'public.ev_recovery_window(uuid,text)'::regprocedure,
    'public.ev_stage_begin(uuid,text,text,integer,text)'::regprocedure
  ] loop
    definition := pg_get_functiondef(signature);
    if length(definition)-length(replace(definition,anchor,''))<>length(anchor)
      or strpos(definition,guard)>0 then
      raise exception 'Unexpected implementation of %', signature;
    end if;
    execute replace(definition,anchor,anchor||E'\n  '||guard);
  end loop;
end
$$;

notify pgrst,'reload schema';
commit;
