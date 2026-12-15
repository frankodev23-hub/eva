begin read only;

do $$
begin
  if to_regprocedure('public.eva_remove_planned_sales_visit(uuid,date,uuid)') is not null then
    raise exception 'La operación ya existe. Ejecutar el verificador sin repetir la instalación.';
  end if;
  if to_regclass('public.sales_route_visits') is null
     or to_regclass('public.customers') is null
     or to_regprocedure('private.field_workspace(uuid)') is null
     or to_regprocedure('private.eva_employee_permissions(uuid,uuid)') is null then
    raise exception 'Faltan dependencias del rutero.';
  end if;
  if not (select relrowsecurity from pg_catalog.pg_class where oid='public.sales_route_visits'::regclass) then
    raise exception 'Se esperaba RLS habilitada en las visitas.';
  end if;
end $$;

rollback;
