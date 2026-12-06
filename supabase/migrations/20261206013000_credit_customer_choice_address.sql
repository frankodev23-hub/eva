begin;

create or replace function public.credit_customer_choices(target_company uuid, term text)
returns table(internal_id text, fields jsonb) language sql stable security definer set search_path = '' as $$
  select c.internal_id, jsonb_build_object('Name', c.fields->'Name', 'Company Name', c.fields->'Company Name',
    'Customer Location', c.fields->'Customer Location', 'Sales Rep', c.fields->'Sales Rep',
    'Shipping Address', coalesce(
      nullif(btrim(c.fields->>'Shipping Address'), ''),
      nullif(btrim(c.fields->>'Default Shipping Address'), ''),
      nullif(concat_ws(', ', coalesce(nullif(btrim(c.fields->>'Shipping Address 1'), ''),
        nullif(btrim(c.fields->>'Shipping Address1'), ''), nullif(btrim(c.fields->>'Ship Address 1'), ''),
        nullif(btrim(c.fields->>'Address'), '')), nullif(btrim(c.fields->>'City'), '')), '')
    ))
  from public.customers c
  where c.company_id = target_company and char_length(btrim(term)) between 2 and 100 and private.followup_name_key(term) <> ''
    and private.can_manage_credit_products(target_company)
    and (strpos(private.followup_name_key(c.fields->>'Name'), private.followup_name_key(term)) > 0
      or strpos(private.followup_name_key(c.fields->>'Company Name'), private.followup_name_key(term)) > 0
      or c.internal_id = btrim(term))
  order by c.fields->>'Name', c.internal_id
  limit 30
$$;

commit;
