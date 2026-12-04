begin;
-- The browser role cannot resolve functions in the private schema directly.
create or replace function public.can_read_customer_finances(target_company uuid,target_customer text)
returns boolean language sql stable security definer set search_path='' as $$
  select private.customer_quick_financial_access(target_company,target_customer)
$$;
commit;
