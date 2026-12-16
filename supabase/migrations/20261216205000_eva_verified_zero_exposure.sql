begin;
set local lock_timeout='2s';

create function private.eva_verified_zero_exposure(c uuid, k text, open_run uuid, as_of timestamptz)
returns boolean language sql stable set search_path='' as $$
  select exists(
    select from eva_sync.publication_pilot op
    join eva_sync.publication_pilot bp on (bp.company_id,bp.source)=(op.company_id,'customerBalances')
    join eva_sync.sync_runs br on (br.company_id,br.source,br.id)=(bp.company_id,bp.source,bp.run_id)
    join eva_sync.customer_balances b on (b.company_id,b.customer_id)=(bp.company_id,k)
    left join eva_sync.staging_rows st on (st.company_id,st.run_id,st.row_key)=(bp.company_id,bp.run_id,jsonb_build_array(k))
    where (op.company_id,op.source,op.run_id,op.published_at)=(c,'openInvoices',open_run,as_of)
      and bp.published_at between now()-interval '48 hours' and now()
      and br.finished_at between now()-interval '48 hours' and now()
      and br.status in ('validated','published')
      and br.received_rows=br.expected_rows and br.expected_rows::text=bp.result->>'rows'
      and br.expected_rows>0 and br.stage_manifest is not null
      and (b.run_id=bp.run_id or st.payload=b.payload)
      and private.eva_settlement_amount(b.payload->>'balance')=0
      and private.eva_settlement_amount(b.payload->>'current_balance')=0
      and private.eva_settlement_amount(b.payload->>'overdue_balance')=0
  )
$$;
revoke all on function private.eva_verified_zero_exposure(uuid,text,uuid,timestamptz) from public,anon,authenticated,service_role;

create function private.eva_score_zero_base(base jsonb, verified_history integer, confirmed boolean)
returns jsonb language sql immutable set search_path='' as $$
  select case when confirmed and verified_history>=5 and base->>'open' is null
    and (base->>'verified')::boolean is true and (base->>'fresh')::boolean is true
  then base||jsonb_build_object('open',0,'overdue',0,'age',0,'zero_balance_confirmed',true,
      'factors',coalesce(base->'factors','{}'::jsonb)||'{"overdue":100,"age":100}'::jsonb)
  else base end
$$;
revoke all on function private.eva_score_zero_base(jsonb,integer,boolean) from public,anon,authenticated,service_role;

create table private.eva_score_zero_exposure_rollback(definition text not null);
alter table private.eva_score_zero_exposure_rollback enable row level security;
revoke all on private.eva_score_zero_exposure_rollback from public,anon,authenticated,service_role;
do $patch$
declare
  original text:=pg_get_functiondef('public.eva_score_v2_step(uuid,uuid,integer)'::regprocedure);
  old_base constant text:='private.eva_score_attach_timeliness(private.eva_score_current_metrics(open_amount,late_amount,age,samples,missing_due=0,true,settings),';
  old_overdue constant text:='''overdue'',case when missing_due=0 and open_amount is not null then late_amount end';
  old_compare constant text:='and previous.basis->>''history_documents'' is not distinct from computed->>''history_documents''';
  updated text;
begin
  if strpos(original,old_base)=0 or strpos(original,old_overdue)=0 or strpos(original,old_compare)=0 then
    raise exception 'Expected EVA Score rolling history pipeline';
  end if;
  insert into private.eva_score_zero_exposure_rollback values(original);
  updated:=replace(original,old_base,$body$private.eva_score_attach_timeliness(private.eva_score_zero_base(
      private.eva_score_current_metrics(open_amount,late_amount,age,samples,missing_due=0,true,settings),
      historical.count,case when open_amount is null and historical.count>=5 then
         private.eva_verified_zero_exposure(c,pending.customer_id,evidence.run_id,evidence.published_at) else false end),$body$);
  updated:=replace(updated,old_overdue,'''evidence_revision'',''zero-decimal-v1''');
  if strpos(updated,'into computed from totals cross join historical;')=0 then
    raise exception 'Expected financial metrics boundary';
  end if;
  updated:=replace(updated,'into computed from totals cross join historical;',$body$into computed from totals cross join historical;
   if computed->>'open' is null or (computed->>'missing_due')::int>0 then
     computed:=computed||jsonb_build_object('overdue',null);
   end if;$body$);
  updated:=replace(updated,old_compare,old_compare||$body$
           and previous.basis->>'evidence_revision'=computed->>'evidence_revision'$body$);
  execute updated;
end
$patch$;
alter table private.eva_score_zero_exposure_rollback add column signature text;
update private.eva_score_zero_exposure_rollback set signature='public.eva_score_v2_step(uuid,uuid,integer)';
do $observations$
declare
  original text:=pg_get_functiondef('public.eva_financial_observations(uuid,text[])'::regprocedure);
  anchor constant text:=$old$)), '{}'::jsonb) from by_customer$old$;
begin
  if strpos(original,anchor)=0 then raise exception 'Expected authorized financial observation query'; end if;
  insert into private.eva_score_zero_exposure_rollback values(original,'public.eva_financial_observations(uuid,text[])');
  execute replace(original,anchor,
    $new$)), '{}'::jsonb) || (
      select coalesce(jsonb_object_agg(x.internal_id,jsonb_build_object(
        'open',0,'overdue',0,'age',null,'documents',current.metrics->'documents',
        'missing_due',0,'period_end',capture.reference_day,'capture_at',capture.published_at,
        'fresh',true,'reliability',capture.reliability,'observed_only',true,
        'zero_balance_confirmed',true,'open_count',0,'overdue_count',0,'aging','[0,0,0,0,0,0,0]'::jsonb)), '{}'::jsonb)
      from allowed x cross join capture
      join private.eva_score_current current on (current.company_id,current.customer_id)=(c,x.internal_id)
      where current.metrics->>'source_run_id'=capture.run_id::text
        and current.metrics->>'zero_balance_confirmed'='true'
        and capture.reliability in ('reconciled','certified')
        and not exists(select from by_customer existing where existing.customer=x.internal_id)
    ) from by_customer$new$);
end
$observations$;
commit;
