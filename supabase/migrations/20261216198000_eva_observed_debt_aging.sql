begin;

create table private.eva_observed_aging_rollback(definition text not null);
revoke all on private.eva_observed_aging_rollback from public,anon,authenticated,service_role;

do $patch$
declare
  original text := pg_get_functiondef('public.eva_financial_observations(uuid,text[])'::regprocedure);
  updated text;
  anchor constant text := 'private.legacy_route_date(i.payload->>''transaction_date'') issued,';
  projection constant text := '     count(*) filter(where due is null or issued is null or due<issued or issued>reference_day) missing_due';
  response constant text := '''observed_only'',true';
begin
  if strpos(original,anchor)=0 or strpos(original,projection)=0 or strpos(original,response)=0 then
    raise exception 'Expected financial observation projection was not found';
  end if;
  insert into private.eva_observed_aging_rollback values(original);
  updated:=replace(original,anchor,anchor||$sql$
     case when private.legacy_route_date(i.payload->>'transaction_date')<=capture.reference_day
           and private.legacy_route_date(i.payload->>'due_date')>=private.legacy_route_date(i.payload->>'transaction_date')
          then greatest(0,capture.reference_day-private.legacy_route_date(i.payload->>'due_date')) end as age_bucket,
$sql$);
  updated:=replace(updated,projection,projection||$sql$,
     count(*) as open_count,
     count(*) filter(where age_bucket>0) as overdue_count,
     jsonb_build_array(
       coalesce(sum(balance) filter(where age_bucket=0),0),
       coalesce(sum(balance) filter(where age_bucket between 1 and 15),0),
       coalesce(sum(balance) filter(where age_bucket between 16 and 30),0),
       coalesce(sum(balance) filter(where age_bucket between 31 and 60),0),
       coalesce(sum(balance) filter(where age_bucket between 61 and 90),0),
       coalesce(sum(balance) filter(where age_bucket>90),0),
       coalesce(sum(balance) filter(where age_bucket is null),0)
     ) aging
$sql$);
  execute replace(updated,response,response||',''open_count'',open_count,''overdue_count'',overdue_count,''aging'',aging');
end
$patch$;

notify pgrst,'reload schema';
commit;
