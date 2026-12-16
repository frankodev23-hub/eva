begin;
set local lock_timeout='2s';

-- Candidates are calendar dates of purchases, never payment or synchronization dates.
create function private.eva_financial_activity(purchases date[], reference_day date)
returns table(state text, first_purchase date, last_purchase date, effective_start date, inactive_on date)
language sql immutable set search_path='' as $$
  with days as (
    select distinct d
    from unnest(purchases) d
    where d is not null and d<=reference_day
  ), timeline as (
    select d,lag(d) over(order by d) previous_purchase from days
  ), cycle as (
    select min(d) first_observed,max(d) last_observed,
      max(d) filter(where d >= (date_trunc('month',previous_purchase::timestamp)+interval '4 months')::date) resumed
    from timeline
  )
  select case
    when last_observed is null then 'insufficient'
    when reference_day >= (date_trunc('month',last_observed::timestamp)+interval '4 months')::date then 'inactive'
    when resumed is not null then 'reactivated'
    when first_observed >= (reference_day-interval '3 months')::date then 'new'
    else 'active' end,
    coalesce(resumed,first_observed),
    last_observed,
    case when last_observed is not null
      then greatest(coalesce(resumed,first_observed),(reference_day-interval '12 months')::date) end,
    (date_trunc('month',last_observed::timestamp)+interval '4 months')::date
  from cycle
$$;
revoke all on function private.eva_financial_activity(date[],date) from public,anon,authenticated,service_role;
commit;
