begin;
do $$
declare signature text;
begin
  foreach signature in array array['public.eva_receivables_portfolio(uuid)','public.eva_receivables_delivery_plan(uuid,date)','public.eva_receivables_notices(uuid,boolean)'] loop
    if to_regprocedure(signature) is null or not has_function_privilege('authenticated',signature,'execute') then
      raise exception 'RPC requerido no disponible: %',signature;
    end if;
    if has_function_privilege('anon',signature,'execute') then
      raise exception 'RPC accesible para anon: %',signature;
    end if;
  end loop;
  if strpos(pg_get_functiondef('public.record_driver_delivery(uuid,date,text,text,text,text,numeric,text,boolean,boolean,text,text,text)'::regprocedure),chr(194)||chr(183))>0 then
    raise exception 'El productor de avisos todavía contiene el separador mal codificado.';
  end if;
end $$;
rollback;
