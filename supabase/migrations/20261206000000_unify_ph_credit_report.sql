begin;

create or replace function public.credit_month_report(target_company uuid,target_month date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not private.can_manage_credit_products(target_company) then raise exception 'Sin acceso a Créditos y Retornos.'; end if;
  return (
    with edited_rows as materialized (
      select r.row_key, r.category,
        case when e.row_key is null then r.cells
          when r.category = 'Dates' then jsonb_set(r.cells, '{1}', to_jsonb(e.expiry))
          when r.category = 'PH' then jsonb_set(r.cells, '{8}', to_jsonb(e.expiry))
          else jsonb_set(jsonb_set(r.cells, '{4}', to_jsonb(e.lot)), '{5}', to_jsonb(e.expiry))
        end as cells
      from private.credit_report_rows(target_company, target_month) r
      left join public.credit_report_edits e
        on e.company_id = target_company and e.report_month = target_month and e.row_key = r.row_key
    ),
    expiry_references as (
      select lower(regexp_replace(btrim(cells->>0), '[[:space:]]+', ' ', 'g')) as product_name,
        min(btrim(cells->>1)) as expiry
      from edited_rows
      where category = 'Dates' and nullif(btrim(cells->>0), '') is not null
        and nullif(btrim(cells->>1), '') is not null
      group by 1
      having count(distinct btrim(cells->>1)) = 1
    )
    select jsonb_build_object(
      'credits', (select count(*) from public.credit_drafts d
        where d.company_id = target_company and d.credit_date >= target_month
          and d.credit_date < target_month + interval '1 month'),
      'rows', coalesce(jsonb_agg(jsonb_build_object(
        'key', r.row_key,
        'category', r.category,
        'cells', case
          when e.expiry is not null and nullif(btrim(r.cells->>8), '') is null
            then jsonb_set(r.cells, '{8}', to_jsonb(e.expiry))
          else r.cells
        end
      ) order by r.category, r.row_key), '[]'::jsonb)
    )
    from edited_rows r
    left join expiry_references e on r.category = 'PH'
      and e.product_name = lower(regexp_replace(btrim(r.cells->>7), '[[:space:]]+', ' ', 'g'))
    where r.category <> 'Dates'
  );
end
$$;

commit;
