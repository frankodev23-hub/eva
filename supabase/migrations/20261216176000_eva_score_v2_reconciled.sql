begin;
set local lock_timeout='2s';

-- Keep the draft separate from the active v1 policy and from Commercial.
insert into private.eva_score_policy(version,effective_at,settings)
select 2,'infinity',settings||jsonb_build_object('allow_reconciled_provisional',true,'alert_points',10)
from private.eva_score_policy where version=1;
insert into private.eva_intelligence_policies(company_id,model,version,rules)
select c.id,'financial',2,p.settings
from public.companies c cross join private.eva_score_policy p
where c.id='32a84624-e9e4-45da-af42-e9446f8f45a9' and p.version=2;

create function public.eva_score_v2_step(c uuid,h uuid,take integer default 35)
returns integer language plpgsql security definer set search_path='' set statement_timeout='7s' as $$
declare settings jsonb; evidence record; pending record; computed jsonb; previous record;
  count_processed int:=0; reference_day date; from_day date; reliability text; event_type text;
  fingerprint text; minimum_doc int; minimum_coverage numeric;
begin
 perform public.ev_stage_authorize(c);
 if not private.eva_open_cert_lease(c,h)
   or not pg_try_advisory_xact_lock(hashtextextended(c::text||':score-v2',0)) then return 0; end if;
 select rules into settings from private.eva_intelligence_policies
 where company_id=c and model='financial' and version=2 and approved_at<=now();
 if not found then return 0; end if;
 minimum_doc:=greatest(5,(settings->>'minimum_documents')::int);
 minimum_coverage:=greatest(35,(settings->>'minimum_coverage')::numeric);
 select a.* into evidence from private.eva_open_cert_attempts a
 where a.company_id=c and a.finished_at is not null and a.published_at between
   now()-make_interval(hours=>least(48,(settings->>'maximum_capture_hours')::int)) and now()
   and jsonb_typeof(a.evidence#>'{1,documents}')='array'
   and exists (select from eva_sync.publication_history p where (p.company_id,p.source,p.run_id)=(c,'openInvoices',a.run_id)
      and p.published_at=a.published_at and p.result->>'missing_retained'='0')
   and ((a.certified_at is not null and a.attestation is not null) or
      (a.reasons=array['independent_attestation_pending'] and settings->>'allow_reconciled_provisional'='true'))
 order by a.published_at desc limit 1;
 if not found then return 0; end if;
 reliability:=case when evidence.certified_at is not null then 'certified' else 'reconciled' end;
 reference_day:=(evidence.published_at at time zone 'America/New_York')::date;
 from_day:=(reference_day-make_interval(months=>(settings->>'months')::int))::date;

 -- An attestor can promote the same evidence after provisional evaluations were persisted.
 if reliability='certified' then
   update private.eva_intelligence_snapshots z set reliability='certified',provisional=false,
     basis=z.basis||'{"reliability":"certified","provisional":false}'
   where (z.company_id,z.model,z.policy_version,z.source_run_id)=(c,'financial',2,evidence.run_id)
     and z.reliability='reconciled';
   update private.eva_score_current z set metrics=z.metrics||'{"reliability":"certified","provisional":false}'
   where z.company_id=c and z.policy_version=2 and z.metrics->>'source_run_id'=evidence.run_id::text
     and z.metrics->>'reliability'='reconciled';
 end if;

 insert into private.eva_intelligence_queue(company_id,model,policy_version,customer_id,source_run_id)
 select distinct c,'financial',2,x.internal_id,evidence.run_id
 from (
   select item->>7 customer_id from jsonb_array_elements(evidence.evidence#>'{1,documents}') item
   union select v.customer_id from private.eva_score_current v where v.company_id=c and v.policy_version=2
 ) candidates join public.customers x on (x.company_id,x.internal_id)=(c,candidates.customer_id)
 on conflict do nothing;

 for pending in select q.customer_id from private.eva_intelligence_queue q
    where q.company_id=c and q.model='financial' and q.policy_version=2 and q.source_run_id=evidence.run_id
    and q.processed_at is null order by q.customer_id limit greatest(1,least(coalesce(take,35),50)) for update skip locked
 loop
   with documents as materialized (
     select item->>0 id,private.legacy_route_date(item->>8) due,private.legacy_route_date(item->>9) issued,
       (item->>5)::numeric/100 balance
     from jsonb_array_elements(evidence.evidence#>'{1,documents}') item
     where item->>7=pending.customer_id and not eva_sync.document_excluded(c,'invoice',item->>0)
   ), totals as (
     select sum(balance) open_amount,coalesce(sum(balance) filter(where due<reference_day),0) late_amount,
       coalesce(sum(balance*(reference_day-due)) filter(where due<reference_day)/
         nullif(sum(balance) filter(where due<reference_day),0),0) age,
       count(*) filter(where due is not null and issued between from_day and reference_day)::int samples,
       count(*) filter(where due is null or (issued is not null and due<issued)) as missing_due,
       md5(string_agg(concat_ws(':',id,due,issued,balance),',' order by id)) as documents_hash
     from documents
   )
   select private.eva_score_current_metrics(open_amount,late_amount,age,samples,missing_due=0,true,settings)
     ||jsonb_build_object('period_start',from_day,'period_end',reference_day,'capture_at',evidence.published_at,
       'missing_due',missing_due,'reliability',reliability,'provisional',reliability='reconciled',
       'source_run_id',evidence.run_id,'documents_hash',documents_hash,
       'overdue',case when missing_due=0 and open_amount is not null then late_amount end)
   into computed from totals;

   if computed->>'score' is not null and (computed->>'documents')::int>=minimum_doc
     and (computed->>'confidence')::numeric>=minimum_coverage then
     fingerprint:=computed->>'documents_hash';
     select z.* into previous from private.eva_intelligence_snapshots z
     where (z.company_id,z.model,z.customer_id,z.policy_version)=(c,'financial',pending.customer_id,2)
     order by z.evaluated_at desc limit 1;

     if not found or previous.period_end<>reference_day or previous.reliability<>reliability
       or previous.basis->>'documents_hash' is distinct from fingerprint then
       insert into private.eva_intelligence_snapshots(company_id,model,policy_version,customer_id,source_run_id,
           period_start,period_end,score,coverage,factors,reliability,provisional,basis)
       values(c,'financial',2,pending.customer_id,evidence.run_id,from_day,reference_day,(computed->>'score')::smallint,
          (computed->>'confidence')::numeric,computed->'factors',reliability,reliability='reconciled',computed)
       on conflict do nothing;
       if found and previous.source_run_id is not null and previous.reliability=reliability
           and previous.coverage=(computed->>'confidence')::numeric
           and previous.basis->>'documents'=computed->>'documents'
           and reference_day-previous.period_end between 1 and 7
           and previous.period_end-previous.period_start between reference_day-from_day-1 and reference_day-from_day+1 then
         event_type:=case
           when (computed->>'score')::int-previous.score<=-greatest(10,(settings->>'alert_points')::int) then 'deterioro'
           when (computed->>'score')::int-previous.score>=greatest(10,(settings->>'alert_points')::int) then U&'recuperaci\00F3n'
         end;
         if event_type is not null then
           insert into private.eva_intelligence_alerts(company_id,policy_version,customer_id,source_run_id,event_type,recipient_id)
           select c,2,pending.customer_id,evidence.run_id,event_type,m.user_id from public.company_members m
           join public.customers x on (x.company_id,x.internal_id)=(c,pending.customer_id)
           cross join lateral private.eva_employee_permissions(c,m.user_id) p
           where m.company_id=c and m.active and p.workspace<>'driver'
             and ((p.workspace='management' and p.access_level in ('owner','admin'))
                 or (x.location_key=any(p.locations) and (p.collections
                   or (p.workspace='seller' and p.sales_rep_key=x.sales_rep_key))))
           on conflict do nothing;
         end if;
       end if;
     end if;
     insert into private.eva_score_history values(c,pending.customer_id,reference_day,2,now(),computed)
     on conflict do nothing;
   else
     computed:=computed||'{"score":null}'::jsonb;
   end if;
   insert into private.eva_score_current as current values(c,pending.customer_id,2,now(),computed)
   on conflict (company_id,customer_id) do update set policy_version=excluded.policy_version,
     evaluated_at=excluded.evaluated_at,metrics=excluded.metrics
   where (current.metrics->>'capture_at')::timestamptz is null
     or (current.metrics->>'capture_at')::timestamptz<=evidence.published_at;
   update private.eva_intelligence_queue q set processed_at=now()
     where (q.company_id,q.model,q.policy_version,q.customer_id,q.source_run_id)=(c,'financial',2,pending.customer_id,evidence.run_id);
   count_processed:=count_processed+1;
 end loop;
 return count_processed;
end $$;

create function public.eva_score_v2_inbox(c uuid)
returns table(customer_id text,customer_name text,event_type text,created_at timestamptz)
language sql stable security definer set search_path='' as $$
  with allowed as materialized (select * from private.eva_intelligence_customers(c,null))
  select a.customer_id,coalesce(x.fields->>'Company Name',x.fields->>'Name',x.internal_id),a.event_type,a.created_at
  from private.eva_intelligence_alerts a join allowed x on x.internal_id=a.customer_id
  where a.company_id=c and a.recipient_id=auth.uid() and a.created_at>=now()-interval '30 days'
  order by a.created_at desc limit 40
$$;
revoke all on function public.eva_score_v2_step(uuid,uuid,integer),public.eva_score_v2_inbox(uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.eva_score_v2_step(uuid,uuid,integer),public.eva_score_v2_inbox(uuid) to authenticated;
revoke execute on function public.eva_open_cert_score_step(uuid,uuid) from authenticated;

notify pgrst,'reload schema';
commit;
