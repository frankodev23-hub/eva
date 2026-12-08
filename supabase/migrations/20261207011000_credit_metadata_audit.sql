begin;
create function public.credit_month_metadata_audit(target_company uuid,target_month date,target_location text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare cad boolean := private.is_cad_location_company(target_company);
begin
  if not coalesce(private.can_manage_credit_products(target_company),false) then raise exception 'Sin acceso a Créditos y Retornos.'; end if;
  return (with raw as (
    select d.id::text||':'||(l->>'key') as key,l->>'category' as category,l->'cells' as cells,
      d.credit_date as day,d.netsuite_document_number as document,
      d.details#>>'{shops,0,fields,Customer Location}' as location,'Registro EVA'::text as source
    from public.credit_drafts d cross join lateral jsonb_array_elements(case when jsonb_typeof(d.details->'reportLines')='array' then d.details->'reportLines' else '[]'::jsonb end) l
    where d.company_id=target_company and d.credit_date>=target_month and d.credit_date<target_month+interval '1 month'
    union all
    select s.row_key,s.category,s.cells,null::date,null::text,case when s.category='PH' then s.cells->>4 end,'Importación EVA'
    from public.credit_report_seed s where s.company_id=target_company and s.report_month=target_month
  ) select coalesce(jsonb_agg(jsonb_build_object('key',r.key,'category',r.category,'product',case when r.category='PH' then r.cells->>7 else r.cells->>1 end,
    'expiry',case when e.row_key is not null then e.expiry when r.category='PH' then r.cells->>8 else r.cells->>5 end,
    'lot',case when r.category='PH' then null when e.row_key is not null then e.lot else r.cells->>4 end,
    'day',coalesce(r.day::text,case when r.category='PH' then r.cells->>1 end),'document',coalesce(r.document,case when r.category='PH' then r.cells->>2 end),
    'location',r.location,'source',case when e.row_key is not null then 'Edición EVA' else r.source end) order by r.category,r.day,r.key),'[]'::jsonb)
    from raw r left join public.credit_report_edits e on e.company_id=target_company and e.report_month=target_month and e.row_key=r.key
    where r.category in ('PH','GNA','Mix') and (coalesce(btrim(target_location),'')='' or
      (case when cad then private.location_key(private.canonical_cad_location(r.location)) else private.credit_report_location_key(r.location) end)=
      (case when cad then private.location_key(private.canonical_cad_location(target_location)) else private.credit_report_location_key(target_location) end)));
end $$;
revoke all on function public.credit_month_metadata_audit(uuid,date,text) from public,anon,authenticated;
grant execute on function public.credit_month_metadata_audit(uuid,date,text) to authenticated;
commit;
