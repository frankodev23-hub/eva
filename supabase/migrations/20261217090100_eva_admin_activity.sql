begin;
create or replace function public.eva_admin_activity(c uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare today date:=(now() at time zone 'America/New_York')::date; result jsonb;
begin
 if public.eva_admin_can_view_sync(c) is not true or not exists(
   select from private.eva_client_scope(c) where not portfolio
 ) then raise insufficient_privilege; end if;
 with captured as materialized (
   select source,run_id from eva_sync.publication_pilot where company_id=c
     and published_at between now()-interval '30 minutes' and now()
 ), debt as (
   select today-private.eva_customer_history_date(i.payload->>'due_date') days,
     eva_sync.ev_numeric(i.payload->>'amount_remaining') amount
   from captured p join eva_sync.open_balance_seen s on s.company_id=c and s.source=p.source and s.last_seen_run=p.run_id
   join eva_sync.invoices i on i.company_id=c and i.internal_id=s.internal_id
   where p.source='openInvoices' and i.payload->>'currency'='USD'
     and lower(btrim(regexp_replace(i.payload->>'status','^.*:', ''))) in ('open','abierta','abierto','partially paid','parcialmente pagada')
     and private.eva_settlement_amount(s.amount_remaining)=private.eva_settlement_amount(i.payload->>'amount_remaining')
     and not exists(select from eva_sync.document_exclusions e where e.company_id=c and e.document_type='invoice' and e.internal_id=i.internal_id)
 ), aging as (
   select case when days is null then 'Sin fecha' when days<=0 then 'Al día' when days<=30 then '1–30' when days<=60 then '31–60' when days<=90 then '61–90' else '91+' end label,sum(amount) amount
   from debt where amount>0 group by 1
 ), credits as (
   select sum(abs(eva_sync.ev_numeric(m.payload->>'amount_remaining'))) amount
   from captured p join eva_sync.open_balance_seen s on s.company_id=c and s.source=p.source and s.last_seen_run=p.run_id
   join eva_sync.credit_memos m on m.company_id=c and m.internal_id=s.internal_id
   where p.source='openCreditMemos' and m.payload->>'currency'='USD' and m.payload->>'status'='Open'
     and private.eva_settlement_amount(s.amount_remaining)=private.eva_settlement_amount(m.payload->>'amount_remaining')
 )
 select jsonb_build_object(
   'capacity',eva_compact.capacity(),
   'sync',(select max(published_at) from eva_sync.publication_pilot where company_id=c),
   'queue',(select count(*) from private.eva_intelligence_queue where company_id=c and model='financial' and processed_at is null),
   'pending',(select count(*) from private.eva_projection_pending where company_id=c),
   'incidents',(select count(*) from private.eva_projection_incidents where company_id=c and recovered_at is null),
   'evaluated',(select count(*) from private.eva_behavior_cache where company_id=c and (metrics->>'sample')::int>=3 and metrics->>'payment_score' is not null),
   'reconciliation',(select jsonb_build_object('at',checked_at,'different',result_row.result->'different','matched',result_row.result->'matched') from eva_sync.financial_checks result_row where company_id=c order by checked_at desc limit 1),
   'imports',(select count(*) from eva_sync.sync_runs where company_id=c and finished_at>=today::timestamp at time zone 'America/New_York' and status in ('validated','historical_loaded')),
   'rows',(select sum(received_rows) from eva_sync.sync_runs where company_id=c and finished_at>=today::timestamp at time zone 'America/New_York' and status in ('validated','historical_loaded')),
   'aging',(select jsonb_object_agg(label,amount) from aging),
   'credits',(select amount from credits)
 ) into result;
 return result;
end
$$;
revoke all on function public.eva_admin_activity(uuid) from public,anon;
grant execute on function public.eva_admin_activity(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
