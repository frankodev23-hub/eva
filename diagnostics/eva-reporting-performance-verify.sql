-- EVA 2.0.0. Verificación de solo lectura.
begin read only;
do $guard$
declare f record;
begin
  for f in select * from (values
    ('eva_compact.eva_report_rows(uuid,date,date)','e184a441ab68c22fadbc0800c83972f0', '0b79c7da5ff9ada8c229775a4a1e18b6'),
    ('public.eva_sales_summary(uuid,date,date,date,date,jsonb)','63e9646455022628a432936a9ddc7bbf', 'b1642ebe715bafda0a7c189691980fdb'),
    ('public.eva_sales_page(uuid,date,date,jsonb,text,integer)','62c3ab5868818a5c34c4e6172c2f098e', '65bda893717901fe6ef522312bba099a'),
    ('eva_compact.eva_report_page_rows(uuid,date,date,jsonb,text,integer)',null::text, '33f22d0607f37d80040a2d59feb31ea5'),
    ('eva_compact.eva_visible_invoice_rows(uuid,date,date,boolean,text)',null::text, '12b193039ce2d274b90e67731889b8d0'),
    ('eva_compact.eva_report_filter(jsonb,jsonb)',null::text, '6988660d7afd4f713a5b049ae1bb5b8b')
  ) as expected(signature, baseline, optimized) loop
    if not exists (select 1 from pg_proc p where p.oid=to_regprocedure(f.signature)
      and md5(replace(p.prosrc, chr(13), '')) =f.optimized
      and p.proowner=(select oid from pg_roles where rolname='postgres'))
       then
      raise exception 'Definición o propietario inesperado para %', f.signature;
    end if;
  end loop;
end
$guard$;
do $acl$
begin
  if not exists (select from pg_proc
    where oid='eva_compact.eva_report_page_rows(uuid,date,date,jsonb,text,integer)'::regprocedure
      and prosecdef and proconfig @> array['search_path=""','plan_cache_mode=force_custom_plan']) then
    raise exception 'La paginación perdió la planificación específica o su contexto seguro';
  end if;
  if exists (select from pg_proc p cross join (values ('anon'),('authenticated'),('service_role')) r(role_name)
    where p.oid in ('eva_compact.eva_report_page_rows(uuid,date,date,jsonb,text,integer)'::regprocedure,'eva_compact.eva_visible_invoice_rows(uuid,date,date,boolean,text)'::regprocedure,'eva_compact.eva_report_filter(jsonb,jsonb)'::regprocedure)
    and has_function_privilege(r.role_name,p.oid,'EXECUTE')) then
    raise exception 'Ayudante interno expuesto';
  end if;
  if exists (select from pg_proc p where p.oid in ('public.eva_sales_summary(uuid,date,date,date,date,jsonb)'::regprocedure,'public.eva_sales_page(uuid,date,date,jsonb,text,integer)'::regprocedure)
    and (not p.prosecdef or p.provolatile<>'s' or has_function_privilege('anon',p.oid,'EXECUTE')
    or not has_function_privilege('authenticated',p.oid,'EXECUTE'))) then
    raise exception 'Permisos de RPC incompatibles';
  end if;
end
$acl$;
select 'firmas, definiciones y permisos verificados' resultado;
rollback;
