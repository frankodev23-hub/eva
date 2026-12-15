do $$
begin
  if to_regprocedure('public.eva_score_read(uuid,text,text,integer,text)') is null
     or to_regprocedure('private.eva_employee_permissions(uuid,uuid)') is null
     or to_regclass('private.eva_score_current') is null
     or to_regclass('private.eva_score_history') is null
     or to_regclass('private.eva_score_policy') is null
     or to_regclass('private.eva_intelligence_snapshots') is null
     or to_regclass('private.eva_intelligence_policies') is null
     or to_regclass('private.eva_intelligence_read_rollback') is not null
     or to_regprocedure('public.eva_commercial_matrix(uuid,text,text,integer,text)') is not null then
    raise exception 'No está disponible el estado esperado para optimizar la lectura.';
  end if;
  if position('private.eva_employee_customer_keys' in pg_get_functiondef(
    'public.eva_score_read(uuid,text,text,integer,text)'::regprocedure))=0 then
    raise exception 'La consulta publicada cambió desde la preverificación.';
  end if;
end $$;
