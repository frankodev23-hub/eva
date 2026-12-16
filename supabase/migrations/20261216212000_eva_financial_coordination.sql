begin;
set local lock_timeout='2s';

-- The existing scheduler lease is the only owner. Keep one fence per company.
alter table private.eva_open_cert_schedule
 add column financial_inputs jsonb,
 add column financial_attempt uuid,
 add column seeded_run uuid,
 add column seeded_version int,
 add column seeded_day date,
 add column seeded_at timestamptz;

create table private.eva_coordination_rollback(signature text primary key,definition text not null);
alter table private.eva_coordination_rollback enable row level security;
revoke all on private.eva_coordination_rollback from public,anon,authenticated,service_role;

-- Provisional feeds permit a capture, never a score on their own. The open
-- reports use consensus instead of CSV staging. Do not infer zero from gaps.
create function private.eva_financial_inputs(c uuid) returns jsonb
language sql volatile set search_path='' as $$
 with locked as materialized (
   select p.source,p.run_id,p.published_at
   from eva_sync.publication_pilot p
   join eva_sync.sync_runs r on (r.company_id,r.source,r.id)=(p.company_id,p.source,p.run_id)
   join eva_sync.publication_history ph on (ph.company_id,ph.source,ph.run_id,ph.published_at)=
     (p.company_id,p.source,p.run_id,p.published_at)
   where p.company_id=c and p.source in ('customerBalances','invoices','creditMemos','payments',
      'paymentApplications','openInvoices','openCreditMemos','unappliedPayments')
     and p.published_at between now()-interval '48 hours' and clock_timestamp()
     and r.finished_at between now()-interval '48 hours' and clock_timestamp()
     and r.status in ('validated','published') and r.expected_rows=r.received_rows
     and r.expected_rows::text=p.result->>'rows' and ph.result->>'rows'=p.result->>'rows'
     and (r.expected_rows>0 or (r.expected_rows=0 and p.source not in ('customerBalances','openInvoices')))
     and (r.stage_manifest is not null or p.source in ('openInvoices','openCreditMemos','unappliedPayments'))
   order by p.source for share of p
 )
 select jsonb_object_agg(source,run_id) from locked
 having count(*)=8 and count(distinct source)=8
   and max(published_at)-min(published_at)<=interval '10 minutes'
$$;

-- Seed once under the score worker's advisory lock. Resume unfinished customers
-- on the next receipt without duplicating processed queue or snapshot history.
create function private.eva_seed_financial(c uuid,v int,r uuid,cutoff timestamptz,day_end date,day_start date)
returns boolean language plpgsql set search_path='' as $$
declare s private.eva_open_cert_schedule%rowtype; current_inputs jsonb; baseline boolean;
begin
 select * into s from private.eva_open_cert_schedule where company_id=c for update;
 if not found or s.financial_inputs is null then return false; end if;
 current_inputs:=private.eva_financial_inputs(c);
 if current_inputs is distinct from s.financial_inputs or current_inputs->>'openInvoices' is distinct from r::text
    or not exists(select from private.eva_open_cert_attempts a where
      (a.company_id,a.id,a.run_id,a.published_at)=(c,s.financial_attempt,r,cutoff) and a.finished_at is not null)
    then return false; end if;
 if s.seeded_run=r and s.seeded_version=v then return s.seeded_day=day_end; end if;
 if s.seeded_at>=cutoff and s.seeded_version=v then return false; end if;
 baseline:=s.seeded_version is distinct from v or s.seeded_day is distinct from day_end
   or not exists(select from private.eva_open_cert_attempts where company_id=c and run_id=s.seeded_run);

 with superseded as (
   delete from private.eva_intelligence_queue q
   where q.company_id=c and q.model='financial' and q.policy_version=v
     and q.source_run_id<>r and q.processed_at is null returning q.customer_id
 ), recent as materialized (
   select source,run_id,published_at,result from eva_sync.publication_history
   where company_id=c and published_at>s.seeded_at and published_at<=cutoff
     and source in ('customerBalances','invoices','creditMemos','payments','paymentApplications')
 ), changed_runs as materialized (
   -- A later no-op import can replace a row's run_id. Include subsequent
   -- versions of a changed window, using the company/run indexes.
   select t.source,t.run_id from recent t join (
     select source,min(published_at) first_change from recent
     where coalesce((result->>'new_rows')::int,1)>0 or coalesce((result->>'modified_rows')::int,1)>0
     group by source
   ) first_run using(source) where t.published_at>=first_run.first_change
 ), manifests as materialized (
   select a.run_id,d.item from private.eva_open_cert_attempts a
   cross join lateral jsonb_array_elements(a.evidence#>'{1,documents}') d(item)
   where a.company_id=c and a.run_id in (s.seeded_run,r)
 ), changed as (
   select customer_id k from superseded
   union select item->>7 from manifests group by item having count(*)=1 or baseline
   union select b.customer_id from changed_runs h join eva_sync.customer_balances b
     on (b.company_id,b.run_id)=(c,h.run_id) where h.source='customerBalances'
   union select i.payload->>'customer_id' from changed_runs h join eva_sync.invoices i
     on (i.company_id,i.run_id)=(c,h.run_id) where h.source='invoices'
   union select i.payload->>'customer_id' from changed_runs h join eva_sync.credit_memos i
     on (i.company_id,i.run_id)=(c,h.run_id) where h.source='creditMemos'
   union select i.payload->>'customer_id' from changed_runs h join eva_sync.payments i
     on (i.company_id,i.run_id)=(c,h.run_id) where h.source='payments'
   union select i.payload->>'customer_id' from changed_runs h join eva_sync.payment_applications i
     on (i.company_id,i.run_id)=(c,h.run_id) where h.source='paymentApplications'
   union select x.customer_id from eva_sync.document_exclusions x join eva_sync.document_events e using(event_key)
     where x.company_id=c and e.company_id=c and e.last_review_at>s.seeded_at and e.last_review_at<=cutoff
   union select customer_id from private.eva_score_current where company_id=c and
     (metrics->>'zero_balance_confirmed'='true' or
      (metrics->>'open' is null and (metrics->>'history_documents')::int>=case when v=3 then 3 else 5 end
        and metrics->>'activity_state' is distinct from 'inactive'))
 )
 insert into private.eva_intelligence_queue(company_id,model,policy_version,customer_id,source_run_id)
 select c,'financial',v,x.internal_id,r from changed d join public.customers x
   on (x.company_id,x.internal_id)=(c,d.k) on conflict do nothing;

 -- Only the initial pass and local day rollover revisit the annual sample.
 -- Revisit prior assessments on rollover for aging, inactivity and expiry.
 if baseline then
   insert into private.eva_intelligence_queue(company_id,model,policy_version,customer_id,source_run_id)
   select c,'financial',v,x.internal_id,r from public.customers x join (
     select i.payload->>'customer_id' k from eva_sync.invoices i
     where i.company_id=c and lower(btrim(i.payload->>'status')) in ('paid in full','open')
       and private.legacy_route_date(i.payload->>'transaction_date') between day_start and day_end
     union select customer_id from private.eva_score_current where company_id=c
   ) active on active.k=x.internal_id where x.company_id=c on conflict do nothing;
 end if;

 update private.eva_open_cert_schedule set seeded_run=r,seeded_version=v,seeded_at=cutoff,seeded_day=day_end where company_id=c;
 return true;
end $$;
revoke all on function private.eva_financial_inputs(uuid),
 private.eva_seed_financial(uuid,int,uuid,timestamptz,date,date) from public,anon,authenticated,service_role;

-- Patch only the pending local definitions. Preserve authorization, lease,
-- cadence, documentary checks, factor weights and approval paths verbatim.
do $install$
declare sig text; original text; body text; anchor text; start_pos int; end_pos int; v int;
begin
 foreach sig in array array['public.eva_open_cert_claim(uuid,uuid)',
   'public.eva_open_cert_publish_documentary(uuid,uuid,uuid,jsonb,jsonb)',
   'public.eva_score_v2_step(uuid,uuid,integer)','private.eva_score_activity_step(uuid,uuid,integer)']
 loop
   original:=pg_get_functiondef(sig::regprocedure);
   insert into private.eva_coordination_rollback values(sig,original);
   if sig like '%cert_claim%' then
     anchor:='update private.eva_open_cert_schedule set last_attempt=';
     if strpos(original,anchor)=0 or strpos(original,'return claimed;')=0 then raise exception 'Claim contract'; end if;
     body:=replace(original,anchor,$patch$
  if private.eva_financial_inputs(c) is null or exists(
    select from private.eva_open_cert_attempts a where a.company_id=c and a.finished_at is null
      and a.started_at>=clock_timestamp()-interval '12 minutes') then return null; end if;
  $patch$||anchor);
     body:=replace(body,'return claimed;',$patch$
  update private.eva_open_cert_schedule set financial_attempt=claimed,financial_inputs=private.eva_financial_inputs(c)
    where company_id=c;
  return claimed;$patch$);
   elsif sig like '%publish_documentary%' then
     anchor:='publication:=public.eva_open_cert_publish(c,h,attempt,rows);';
     if strpos(original,anchor)=0 then raise exception 'Publication contract'; end if;
     body:=replace(original,anchor,$patch$
  perform 1 from private.eva_open_cert_schedule s where s.company_id=c and s.financial_attempt=attempt
    and s.financial_inputs=private.eva_financial_inputs(c) for update;
  if not found then raise exception 'Financial input publications changed'; end if;
  publication:=public.eva_open_cert_publish(c,h,attempt,rows);
  update private.eva_open_cert_schedule s set financial_inputs=private.eva_financial_inputs(c)
    where s.company_id=c and s.financial_attempt=attempt;
  if not exists(select from private.eva_open_cert_schedule s where s.company_id=c
      and s.financial_inputs->>'openInvoices'=(select a.run_id::text from private.eva_open_cert_attempts a
       where (a.company_id,a.id)=(c,attempt))) then
    raise exception 'Incomplete financial publication'; end if;$patch$);
   else
     v:=case when sig like '%activity_step%' then 3 else 2 end;
     start_pos:=strpos(original,'insert into private.eva_intelligence_queue(');
     end_pos:=strpos(original,'for pending in select');
     if start_pos=0 or end_pos<=start_pos or strpos(original,'op.published_at')=0
       or strpos(original,'set processed_at=now()')=0 then raise exception 'Queue contract'; end if;
     body:=left(original,start_pos-1)||format(
       'if not private.eva_seed_financial(c,%s,evidence.run_id,evidence.published_at,reference_day,from_day) then return 0; end if; ',
       v)||substr(original,end_pos);
     if strpos(body,'order by q.customer_id limit')=0 then raise exception 'Queue ordering contract'; end if;
     body:=replace(body,'order by q.customer_id limit','order by q.queued_at,q.customer_id limit');
     -- queued_at already uses clock_timestamp(). Transaction start may precede admission.
     body:=replace(body,'set processed_at=now()','set processed_at=clock_timestamp()');
   end if;
   execute body;
 end loop;
end $install$;
commit;
