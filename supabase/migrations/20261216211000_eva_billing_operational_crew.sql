begin;
set local lock_timeout='2s';

-- Operational roster from the existing logistics catalog. Drivers can only
-- see routes explicitly assigned to them, never this company-wide roster.
create function public.eva_billing_driver_options(c uuid)
returns table(kind text,label text,territory text,display_name text)
language sql stable security definer set search_path='' as $$
  select r.kind,r.label,r.territory,coalesce(r.display_name,r.label)
  from public.route_catalog r
  left join public.driver_route_assignments a on (a.company_id,a.resource_id)=(r.company_id,r.resource_id)
  where r.company_id=c and r.kind='driver' and r.resource_active
    and private.eva_dispatch_scope(c,'[]')
    and (a.user_id is null or (
      private.eva_has_driver_role(c,a.user_id) and exists(
        select from public.company_members m where (m.company_id,m.user_id)=(c,a.user_id) and m.active)
    ))
$$;
revoke all on function public.eva_billing_driver_options(uuid) from public,anon,authenticated,service_role;
grant execute on function public.eva_billing_driver_options(uuid) to authenticated;

create table private.eva_billing_crew_rollback(signature regprocedure primary key,definition text not null);
alter table private.eva_billing_crew_rollback enable row level security;
revoke all on private.eva_billing_crew_rollback from public,anon,authenticated,service_role;

do $migration$
declare
  guard constant text:='cardinality(allowed)>0 and not exists(';
  location_scope constant text:=' and x.location_key=any(allowed)';
  signature regprocedure;
  ddl text;
  begin_guard int;
  end_guard int;
begin
  ddl:=pg_get_functiondef('private.eva_route_documents_at(uuid,jsonb,text[])'::regprocedure);
  if strpos(ddl,guard)=0 or strpos(ddl,location_scope)=0 then raise exception 'Expected exact document scope'; end if;
  execute replace(replace(replace(ddl,
    'private.eva_route_documents_at(c uuid, sheet jsonb, allowed text[])',
    'private.eva_billing_route_documents_exist(c uuid, sheet jsonb)'),
    guard,'not exists('),location_scope,'');

  signature:='private.eva_sync_route_publication()'::regprocedure;
  ddl:=pg_get_functiondef(signature);
  insert into private.eva_billing_crew_rollback values(signature,ddl);
  begin_guard:=strpos(ddl,'    if not private.eva_route_documents_at(c,revised,array[');
  ddl:=replace(ddl,chr(13),'');
  begin_guard:=strpos(ddl,'    if not private.eva_route_documents_at(c,revised,array[');
  end_guard:=strpos(ddl,'    if publication.sheet_id is null then'||chr(10)||'      insert into');
  if begin_guard=0 or end_guard<=begin_guard or strpos(ddl,'private.eva_dispatch_scope(c,jsonb_build_array(prior,revised))')=0 then
    raise exception 'Expected billing publication checks';
  end if;
  execute substring(ddl for begin_guard-1)||$body$
    if not private.eva_billing_route_documents_exist(c,revised) then
      raise exception 'Los documentos deben pertenecer a la empresa y coincidir con sus identificadores.';
    end if;
    select a.user_id into target_user
    from public.driver_route_assignments a
    where (a.company_id,a.resource_id)=(c,resource.resource_id);
    if target_user is not null and (
      not private.eva_has_driver_role(c,target_user) or not exists(
        select from public.company_members m where (m.company_id,m.user_id)=(c,target_user) and m.active)
    ) then
      raise exception 'La cuenta vinculada ya no está habilitada como conductor.';
    end if;
$body$||substring(ddl from end_guard);

  signature:='private.eva_attach_pending_routes()'::regprocedure;
  ddl:=pg_get_functiondef(signature);
  insert into private.eva_billing_crew_rollback values(signature,ddl);
  if strpos(ddl,'and r.resource_active and private.location_key(r.territory)=any(p.locations)')=0
    or strpos(ddl,'private.eva_route_documents_at(a.company_id,f.sheet,p.locations)')=0 then
    raise exception 'Expected pending route guards';
  end if;
  execute replace(replace(ddl,'and r.resource_active and private.location_key(r.territory)=any(p.locations)',
      'and r.resource_active'),
    'private.eva_route_documents_at(a.company_id,f.sheet,p.locations)',
    'private.eva_billing_route_documents_exist(a.company_id,f.sheet)');
end
$migration$;

revoke all on function private.eva_billing_route_documents_exist(uuid,jsonb) from public,anon,authenticated,service_role;
notify pgrst,'reload schema';
commit;
