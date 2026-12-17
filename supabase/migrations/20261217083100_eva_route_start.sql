begin;
create or replace function public.eva_route_start(c uuid,d date,s text,r text,request_id uuid)
returns boolean language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
begin
  if auth.uid() is null or d is distinct from (now() at time zone 'America/New_York')::date or request_id is null then
    raise exception 'Solo puedes iniciar una ruta de hoy' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(jsonb_build_array('eva-start',c,d,s)::text,0));
  if not exists(select from public.driver_delivery_stops(c,d) x where x.sheet_id=s and x.row_key=r and x.outcome is null) then
    raise exception 'Parada no disponible para tu ruta' using errcode='42501';
  end if;
  if exists(select from private.eva_route_activity a where (a.company_id,a.day,a.sheet_id,a.driver_id)=(c,d,s,auth.uid()) and a.kind='en_route') then
    return false;
  end if;
  perform public.eva_driver_event(c,d,s,r,'en_route',null,null,request_id);
  return true;
end
$$;
revoke all on function public.eva_route_start(uuid,date,text,text,uuid) from public,anon;
grant execute on function public.eva_route_start(uuid,date,text,text,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
