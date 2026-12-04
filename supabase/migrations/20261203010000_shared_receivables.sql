begin;
create function public.load_receivables_snapshot(target_company uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare viewer_scope text := private.receivables_snapshot_scope(target_company);
  source jsonb;
  visible jsonb;
begin
  if viewer_scope is null then raise exception 'Sin acceso a Cobranzas.'; end if;
  select s.payload into source
  from public.receivables_snapshots s
  where s.company_id=target_company and (s.scope='business'
    or (s.user_id=auth.uid() and s.scope=viewer_scope))
  order by s.updated_at desc, (s.scope='business') desc, s.user_id
  limit 1;
  if source is null or viewer_scope='business' then return source; end if;

  with catalog_matches as (
    select private.followup_name_key(alias.name) as name_key,
      max(c.fields->>'Customer Location') as location, max(c.fields->>'Sales Rep') as seller,
      max(c.fields->>'CAD Territory') as route
    from public.customers c
    cross join lateral (select distinct name from unnest(array[c.fields->>'Name',c.fields->>'Company Name']) as raw(name)
      where nullif(private.followup_name_key(name),'') is not null) alias
    where c.company_id=target_company
    group by private.followup_name_key(alias.name)
    having count(distinct c.internal_id)=1
  ), allowed as (
    select entry.value, entry.ordinality, m.location,m.seller,m.route
    from jsonb_array_elements(source->'customers') with ordinality entry(value,ordinality)
    join catalog_matches m on m.name_key=private.followup_name_key(entry.value->>'name')
    join public.company_members viewer on viewer.company_id=target_company and viewer.user_id=auth.uid()
    where m.location=any(array_append(viewer.additional_locations,viewer.customer_location))
  )
  select coalesce(jsonb_agg(value || jsonb_build_object('location',location,
    'seller',coalesce(seller,value->>'seller'),'route',coalesce(route,value->>'route')) order by ordinality),'[]'::jsonb)
    into visible from allowed;
  return source || jsonb_build_object('customers',visible,'missing',0);
end
$$;
revoke all on function public.load_receivables_snapshot(uuid) from public,anon,authenticated;
grant execute on function public.load_receivables_snapshot(uuid) to authenticated;
commit;
