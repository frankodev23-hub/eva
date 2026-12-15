begin;

create function public.eva_commercial_factors(c uuid, customer text, evaluated timestamptz, version integer)
returns jsonb
language sql stable security definer set search_path='' set statement_timeout='5s' as $$
  select jsonb_build_object('policy_version',s.policy_version,'evaluated_at',s.evaluated_at,'factors',
    jsonb_strip_nulls(jsonb_build_object(
      'volume',s.factors->'volume','frequency',s.factors->'frequency',
      'continuity',s.factors->'continuity','tenure',s.factors->'tenure',
      'growth',s.factors->'growth','share',s.factors->'share',
      'trend',s.factors->'trend','recency',s.factors->'recency')))
  from public.eva_commercial_read(c,array[customer]) visible
  join lateral (
    select x.policy_version,x.evaluated_at,x.factors
    from private.eva_intelligence_snapshots x
    where (x.company_id,x.model,x.customer_id)=(c,'commercial',visible.customer_id)
      and x.policy_version=visible.policy_version and x.evaluated_at=visible.evaluated_at
    order by x.source_run_id desc
    limit 1
  ) s on true
  where visible.evaluated_at=evaluated and visible.policy_version=version;
$$;
revoke all on function public.eva_commercial_factors(uuid,text,timestamptz,integer) from public,anon,authenticated,service_role;
grant execute on function public.eva_commercial_factors(uuid,text,timestamptz,integer) to authenticated;
notify pgrst,'reload schema';
commit;
