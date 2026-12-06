begin;

create function private.eva_credit_934_identity(fields jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select coalesce(jsonb_object_agg(key,
    case when key in ('quantity','unit_price','total') and cleaned ~ '^[+-]?[0-9]+(\.[0-9]+)?$'
         then to_jsonb(trim_scale(cleaned::numeric)::text)
         else to_jsonb(btrim(value)) end
  ) filter (where btrim(value) <> ''), '{}'::jsonb)
  from jsonb_each_text(fields - 'row_key') as f(key,value)
  cross join lateral (
    select regexp_replace(regexp_replace(btrim(value),'^\((.*)\)$','-\1'),'[$,[:space:]]','','g') as cleaned
  ) n
$$;
revoke all on function private.eva_credit_934_identity(jsonb) from public,anon,authenticated;

create function public.sync_eva_general_credit_934(target_company uuid, records jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare inserted integer;
begin
  if not coalesce(private.can_sync_eva_netsuite(target_company),false)
    or not coalesce(private.company_access(target_company) in ('owner','admin'),false) then
    raise exception using errcode='42501', message='Sin acceso para sincronizar el reporte 934.';
  end if;
  if jsonb_typeof(records) is distinct from 'array' or jsonb_array_length(records)>250 then
    raise exception 'Lote del reporte 934 inválido.';
  end if;
  if exists (select from jsonb_array_elements(records) r
     where coalesce(r->>'row_key','') !~ '^[0-9a-f]{64}:[1-9][0-9]{0,6}$'
       or nullif(r->>'credit_date','') is null or nullif(r->>'document_number','') is null) then
    raise exception 'Hay líneas del reporte 934 sin fecha o documento.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('eva-credit-934:' || target_company::text,0));
  insert into public.eva_general_credit_lines(company_id,row_key,credit_date,document_number,location,fields)
  select target_company,r->>'row_key',(r->>'credit_date')::date,r->>'document_number',
    coalesce(r->>'location',''),r-'row_key'
  from jsonb_array_elements(records) r
  where split_part(r->>'row_key',':',2)::integer > (
    select count(*) from public.eva_general_credit_lines existing
    where existing.company_id=target_company and existing.credit_date=(r->>'credit_date')::date
      and existing.document_number=r->>'document_number'
      and private.eva_credit_934_identity(existing.fields)=private.eva_credit_934_identity(r)
  )
  on conflict(company_id,row_key) do nothing;
  get diagnostics inserted=row_count;
  return inserted;
end
$$;
revoke all on function public.sync_eva_general_credit_934(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.sync_eva_general_credit_934(uuid,jsonb) to authenticated;

commit;
