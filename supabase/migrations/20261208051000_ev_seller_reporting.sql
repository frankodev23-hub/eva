begin;
-- Seller identity is resolved server-side, never from a browser filter.
create or replace function public.read_eva_personal_sales_reporting(target_company uuid, first_day date, last_day date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare rep text;
begin
  if private.field_workspace(target_company) is distinct from 'seller' then
    raise exception 'Sin acceso al reporte personal de ventas.' using errcode='42501';
  end if;
  select private.followup_name_key(m.sales_rep) into rep from public.company_members m
  where m.company_id=target_company and m.user_id=auth.uid() and m.active;
  if coalesce(rep,'')='' then raise exception 'No tienes un vendedor asignado.' using errcode='42501'; end if;
  return (with archived as materialized (
    select date_trunc('month',a.transaction_date)::date as month, max(st.completed_at) as updated_at,
      jsonb_agg(a.document || jsonb_build_object('id',a.record_id) order by a.transaction_date,a.record_id) as invoices
    from public.eva_transaction_archive a
    join public.eva_transaction_archive_state st on st.company_id=a.company_id
    where a.company_id=target_company and a.kind='invoice' and a.transaction_date between first_day and last_day
      and private.followup_name_key(a.document->>'seller')=rep and a.document->>'amount' is not null
    group by 1
  ), cached as materialized (
    select s.month_start as month,s.built_at as updated_at,
      coalesce((select jsonb_agg(i) from jsonb_array_elements(s.invoices) i
        where private.followup_name_key(i->>'seller')=rep and not exists (
          select 1 from public.eva_transaction_archive a where a.company_id=target_company and a.kind='invoice'
          and a.transaction_date between s.month_start and (s.month_start+interval '1 month - 1 day')::date
          and a.document->>'number'=i->>'number' and a.document->>'date'=i->>'date'
        )), '[]'::jsonb) as invoices
    from eva_compact.sales_reporting_months s where s.company_id=target_company
      and s.month_start between date_trunc('month',first_day)::date and last_day
  ), combined as (
    select month,updated_at,invoices,'archive'::text as source from archived
    union all select month,updated_at,invoices,'compact' from cached
  ), pending as (
    select m.day::date as month from generate_series(date_trunc('month',first_day),date_trunc('month',last_day),interval '1 month') m(day)
    cross join lateral (select count(*) n,max(b.committed_at) stamp from eva_compact.import_blocks b
      where b.company_id=target_company and b.source='salesDetails' and b.date_from <= (m.day+interval '1 month - 1 day')::date and b.date_to>=m.day::date) marks
    where marks.n>0 and not exists(select 1 from eva_compact.sales_reporting_months s where s.company_id=target_company and s.month_start=m.day::date and s.block_count=marks.n and s.last_block_at is not distinct from marks.stamp)
  ) select jsonb_build_object('months',coalesce((select jsonb_agg(to_jsonb(c) order by c.month) from combined c where jsonb_array_length(c.invoices)>0),'[]'::jsonb),'pending',coalesce((select jsonb_agg(p.month order by p.month) from pending p),'[]'::jsonb)));
end $$;
revoke all on function public.read_eva_personal_sales_reporting(uuid,date,date) from public,anon,authenticated;
grant execute on function public.read_eva_personal_sales_reporting(uuid,date,date) to authenticated;
notify pgrst,'reload schema';
commit;
