begin;
create table private.eva_credit_location_rollback(definition text not null);
alter table private.eva_credit_location_rollback enable row level security;
revoke all on private.eva_credit_location_rollback from public,anon,authenticated,service_role;
do $migration$
declare
  definition text:=pg_get_functiondef('public.credit_month_report(uuid,date,text)'::regprocedure);
  location_anchor constant text:='nullif(btrim(d.details#>>''{shops,0,fields,Customer Location}''),'''')';
  rows_anchor constant text:='jsonb_agg(row order by ordinal) from report_rows';
begin
  if strpos(definition,location_anchor)=0 or strpos(definition,rows_anchor)=0 then
    raise exception 'Expected monthly credit report location projection';
  end if;
  insert into private.eva_credit_location_rollback values(definition);
  definition:=replace(definition,location_anchor,$sql$
        case when row->>'category' in ('Mix','GNA') and jsonb_array_length(row->'cells')>=9
          then nullif(btrim(row#>>'{cells,7}'),'') end,
        $sql$||location_anchor);
  execute replace(definition,rows_anchor,$sql$
    jsonb_agg(case when row->>'category' in ('Mix','GNA') and jsonb_array_length(row->'cells')=8 then
      jsonb_set(row,'{cells}',jsonb_insert(row->'cells','{7}',coalesce(to_jsonb(location),'null'::jsonb)))
      else row end order by ordinal) from report_rows$sql$);
end
$migration$;
notify pgrst,'reload schema';
commit;
