begin;
set local lock_timeout='2s';
create table private.eva_inventory_grouped_rollback(definition text not null);
revoke all on private.eva_inventory_grouped_rollback from public,anon,authenticated,service_role;

do $install$
declare
  target constant regprocedure := 'public.eva_inventory_publish_complete(uuid,uuid,uuid,timestamptz,integer,text,jsonb)';
  original text := pg_get_functiondef(target);
  patched text := replace(original,chr(13),'');
  count_at integer;
  delta_at integer;
  write_at integer;
  verify_at integer;
begin
  count_at:=strpos(patched,'  select count(*) filter(where v.company_id is null),');
  delta_at:=strpos(patched,'  select coalesce(jsonb_agg(jsonb_build_array(d.item_id,d.location_id,d.fingerprint)');
  if count_at=0 or delta_at<=count_at then raise exception 'Unexpected inventory comparison definition'; end if;
  patched:=substring(patched for count_at-1)||$new$
  -- One grouped comparison classifies each current key. Reuse its result
  -- for the write and for the counts rather than probing inventory again.
  create temporary table pg_temp.ev_inventory_changes on commit drop as
    select i.item_id,i.location_id,v.company_id is null new_key
    from pg_temp.ev_inventory_input i left join eva_sync.inventory v
      on (v.company_id,v.item_id,v.location_id)=(c,i.item_id,i.location_id)
    where v.payload is distinct from i.payload;
  analyze pg_temp.ev_inventory_changes;
  select count(*) filter(where new_key),count(*) filter(where not new_key)
    into inserted,modified from pg_temp.ev_inventory_changes;
  select count(*) into missing from eva_sync.inventory v where v.company_id=c and not exists(
    select from pg_temp.ev_inventory_input i where (i.item_id,i.location_id)=(v.item_id,v.location_id));

  -- Compute the missing content-addressed objects once, retaining an exact
  -- payload equality check for existing fingerprints.
  create temporary table pg_temp.ev_inventory_unarchived on commit drop as
    select i.fingerprint,i.payload,v.fingerprint is null is_new,
      v.fingerprint is not null and v.payload is distinct from i.payload collision
    from pg_temp.ev_inventory_input i left join private.eva_inventory_payload_versions v
      on (v.company_id,v.fingerprint)=(c,i.fingerprint)
    where v.fingerprint is null or v.payload is distinct from i.payload;
  if exists(select from pg_temp.ev_inventory_unarchived where collision) then
    raise exception 'Inventory archive hash collision';
  end if;
  insert into private.eva_inventory_payload_versions(company_id,fingerprint,payload)
    select c,i.fingerprint,i.payload from pg_temp.ev_inventory_unarchived i where i.is_new;
  drop table pg_temp.ev_inventory_unarchived;
$new$||substring(patched from delta_at);
  write_at:=strpos(patched,'    select c,attempt,i.payload from pg_temp.ev_inventory_input i where not exists(');
  verify_at:=strpos(patched,'    on conflict(company_id,item_id,location_id) do update set run_id=excluded.run_id');
  if write_at=0 or verify_at<=write_at then raise exception 'Unexpected inventory write definition'; end if;
  patched:=substring(patched for write_at-1)||$new$
    select c,attempt,i.payload from pg_temp.ev_inventory_input i
    join pg_temp.ev_inventory_changes d using(item_id,location_id)
$new$||substring(patched from verify_at);
  patched:=replace(patched,'  drop table pg_temp.ev_inventory_input;'||chr(10)||'  if eva_compact.capacity()',
    '  drop table pg_temp.ev_inventory_input,pg_temp.ev_inventory_changes;'||chr(10)||'  if eva_compact.capacity()');
  insert into private.eva_inventory_grouped_rollback values(original);
  execute patched;
end
$install$;
-- The production plan spilled with 3,500 kB. Limit this higher allowance to
-- this single leased publication and keep its existing statement timeout.
alter function public.eva_inventory_publish_complete(uuid,uuid,uuid,timestamptz,integer,text,jsonb)
  set work_mem='24MB';
notify pgrst,'reload schema';
commit;
