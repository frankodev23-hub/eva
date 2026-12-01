begin;

-- Only manually maintained catalog records, never employee accounts.
delete from public.route_catalog
where company_id::text = (
  select case when count(*) = 1 then min(id::text) end
  from public.companies where lower(btrim(name)) = 'cad import inc'
)
  and kind in ('driver', 'vehicle')
  and private.location_key(territory) is null;

-- Preserve legacy data in other companies while validating new rows.
alter table public.route_catalog add constraint route_catalog_territory_required
  check (kind not in ('driver', 'vehicle') or nullif(btrim(territory), '') is not null) not valid;

commit;
