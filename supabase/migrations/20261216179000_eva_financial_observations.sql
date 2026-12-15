begin;

create function public.eva_financial_observations(c uuid, customers text[])
returns jsonb language sql stable security definer set search_path='' set statement_timeout='4s' as $$
 with allowed as materialized (
   select x.internal_id from private.eva_intelligence_customers(c,null) x
   where cardinality(customers) between 1 and 100 and x.internal_id=any(customers)
 ), capture as materialized (
   select p.run_id,p.published_at,(p.published_at at time zone 'America/New_York')::date reference_day,
     case when a.certified_at is not null and a.attestation is not null
       and p.result->>'completeness_verified'='true' then 'certified'
       when a.finished_at is not null and a.reasons=array['independent_attestation_pending']
       and p.result->>'missing_retained'='0' then 'reconciled'
       else 'provisional' end reliability
   from eva_sync.publication_pilot p left join private.eva_open_cert_attempts a
     on (a.company_id,a.run_id,a.published_at)=(p.company_id,p.run_id,p.published_at)
   where (p.company_id,p.source)=(c,'openInvoices')
     and p.published_at between now()-interval '48 hours' and now()
 ), documents as materialized (
   select x.internal_id customer,capture.reference_day,capture.published_at,capture.reliability,
     private.legacy_route_date(i.payload->>'due_date') due,
     private.legacy_route_date(i.payload->>'transaction_date') issued,
     eva_sync.ev_numeric(s.amount_remaining) balance
   from allowed x cross join capture
   join eva_sync.invoices i on i.company_id=c and i.payload->>'customer_id'=x.internal_id
   join eva_sync.open_balance_seen s on (s.company_id,s.source,s.internal_id,s.last_seen_run)=(i.company_id,'openInvoices',i.internal_id,capture.run_id)
   where i.payload->>'currency'='USD' and not eva_sync.document_excluded(c,'invoice',i.internal_id)
     and eva_sync.ev_numeric(s.amount_remaining)>0
     and eva_sync.ev_modified(i.payload->>'last_modified_at')=s.modified
 ), by_customer as (
   select customer,reference_day,published_at,reliability,sum(balance) open,
     coalesce(sum(balance) filter(where due<reference_day),0) overdue,
     sum(balance*(reference_day-due)) filter(where due<reference_day) late_days,
     count(*) filter(where due>=issued and issued between (reference_day-interval '12 months')::date and reference_day) documents,
     count(*) filter(where due is null or issued is null or due<issued or issued>reference_day) missing_due
   from documents group by customer,reference_day,published_at,reliability
 )
 select coalesce(jsonb_object_agg(customer,jsonb_build_object(
   'open',open,'overdue',case when missing_due=0 then overdue end,
   'age',case when missing_due=0 then late_days/nullif(overdue,0) end,
   'documents',documents,'missing_due',missing_due,'period_end',reference_day,
   'capture_at',published_at,'fresh',true,'reliability',reliability,'observed_only',true
 )), '{}'::jsonb) from by_customer
$$;

revoke all on function public.eva_financial_observations(uuid,text[]) from public,anon;
grant execute on function public.eva_financial_observations(uuid,text[]) to authenticated;
notify pgrst,'reload schema';
commit;
