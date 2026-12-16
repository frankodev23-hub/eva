begin;
set local lock_timeout='2s';
create table private.eva_credit_location_rollback(definition text not null);
alter table private.eva_credit_location_rollback enable row level security;
revoke all on private.eva_credit_location_rollback from public,anon,authenticated,service_role;
do $migration$
declare
  definition text:=pg_get_functiondef('public.credit_month_report(uuid,date,text)'::regprocedure);
  location_anchor constant text:='nullif(btrim(d.details#>>''{shops,0,fields,Customer Location}''),'''')';
  rows_anchor constant text:='jsonb_agg(row order by ordinal) from report_rows';
  final_anchor constant text:=replace($sql$jsonb_agg(case when row->>'category' in ('GNA','Mix') then
          jsonb_set(row,'{cells}',jsonb_insert(row->'cells','{7}',coalesce(to_jsonb(location),'null'::jsonb)))
          else row end order by ordinal) from final_rows$sql$,chr(13),'');
  amount_anchor constant text:=$sql$private.eva_credit_report_number(r.row#>>'{cells,7}')$sql$;
  target_rows text;
begin
  if strpos(definition,location_anchor)=0 then
    raise exception 'Expected monthly credit report location projection';
  end if;
  insert into private.eva_credit_location_rollback values(definition);
  definition:=replace(definition,chr(13),'');
  if strpos(definition,rows_anchor)>0 then
    target_rows:='report_rows';
  elsif strpos(definition,final_anchor)>0 and strpos(definition,amount_anchor)>0
    and strpos(definition,'ranked_gna as (')>0 and strpos(definition,'clean_report_rows as (')>0 then
    -- Preserve the verified November rows and compare GNA amounts, never locations.
    target_rows:='final_rows';
    definition:=replace(definition,amount_anchor,$sql$private.eva_credit_report_number(
          case when jsonb_array_length(r.row->'cells')=9 then r.row#>>'{cells,8}'
               else r.row#>>'{cells,7}' end)$sql$);
  else
    raise exception 'Unexpected monthly credit report aggregation';
  end if;
  definition:=replace(definition,location_anchor,$sql$
        case when row->>'category' in ('Mix','GNA') and jsonb_array_length(row->'cells')>=9
          then nullif(btrim(row#>>'{cells,7}'),'') end,
        $sql$||location_anchor);
  execute replace(definition,case when target_rows='final_rows' then final_anchor else rows_anchor end,$sql$
    jsonb_agg(case when row->>'category' in ('Mix','GNA') and jsonb_array_length(row->'cells')=8 then
      jsonb_set(row,'{cells}',jsonb_insert(row->'cells','{7}',coalesce(to_jsonb(location),'null'::jsonb)))
      else row end order by ordinal) from $sql$||target_rows);
end
$migration$;
notify pgrst,'reload schema';
commit;
