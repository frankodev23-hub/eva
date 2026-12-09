begin;
create table if not exists eva_sync.financial_checks (
 company_id uuid not null, checked_at timestamptz not null default clock_timestamp(), result jsonb not null,
 primary key(company_id,checked_at));
alter table eva_sync.financial_checks enable row level security;
revoke all on eva_sync.financial_checks from public,anon,authenticated;
create or replace function public.ev_financial_check(target_company uuid, holder uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare r jsonb; previous jsonb; last_check timestamptz; coverage integer; oldest timestamptz; newest timestamptz;
begin
 perform public.ev_stage_authorize(target_company);
 if not exists(select 1 from eva_sync.scheduler_pilot where company_id=target_company and lease_id=holder and expires_at>clock_timestamp()) then raise exception 'Turno inválido'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target_company::text||':financial_checks',0));
 select checked_at,result into last_check,previous from eva_sync.financial_checks where company_id=target_company order by checked_at desc limit 1;
 if last_check>clock_timestamp()-interval '5 minutes' then return previous; end if;
 select count(*),min(published_at),max(published_at) into coverage,oldest,newest from eva_sync.publication_pilot where company_id=target_company and source in ('invoices','creditMemos','unappliedPayments','customerBalances','openInvoices','openCreditMemos');
 if coverage<>6 or oldest<clock_timestamp()-interval '20 minutes' then return jsonb_build_object('status','waiting'); end if;
 with docs as (
 select payload->>'customer_id' customer_id,eva_sync.ev_numeric(payload->>'amount_remaining') amount from eva_sync.invoices where company_id=target_company and upper(trim(payload->>'currency')) in ('USD','US DOLLAR','US DOLLARS','USA DOLLAR','USA DOLLARS')
 union all select payload->>'customer_id',-abs(eva_sync.ev_numeric(payload->>'amount_remaining')) from eva_sync.credit_memos where company_id=target_company and upper(trim(payload->>'currency')) in ('USD','US DOLLAR','US DOLLARS','USA DOLLAR','USA DOLLARS')
 union all select customer_id,-eva_sync.ev_numeric(payload->>'unapplied_amount') from eva_sync.unapplied_payments where company_id=target_company and active
 ), totals as (select customer_id,sum(amount) amount,count(*) filter(where amount is null) invalid from docs group by customer_id), balances as (select customer_id,eva_sync.ev_numeric(payload->>'balance') amount from eva_sync.customer_balances where company_id=target_company), comparison as (select b.amount reference,coalesce(t.invalid,0) invalid,round(coalesce(t.amount,0)-b.amount,2) difference from balances b full join totals t using(customer_id))
 select jsonb_build_object('status','provisional','total',count(*),'matched',count(*) filter(where difference=0 and invalid=0),'different',count(*) filter(where difference<>0),'missing',count(*) filter(where reference is null),'invalid',coalesce(sum(invalid),0),'absolute',coalesce(sum(abs(difference)),0),'net',coalesce(sum(difference),0),'oldest_source',oldest,'newest_source',newest,'pending_documents',(select count(*) from eva_sync.ev_open_document_review where company_id=target_company)+(select count(*) from eva_sync.ev_unapplied_review where company_id=target_company)) into r from comparison;
 r:=r||jsonb_build_object('checked_at',clock_timestamp(),'consecutive_discrepancies',case when (r->>'different')::int+(r->>'missing')::int+(r->>'invalid')::int>0 then coalesce((previous->>'consecutive_discrepancies')::int,0)+1 else 0 end);
 insert into eva_sync.financial_checks(company_id,result) values(target_company,r);
 delete from eva_sync.financial_checks where company_id=target_company and checked_at<clock_timestamp()-interval '30 days';
 return r;
end $$;
create or replace function public.ev_financial_check_history(target_company uuid) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform public.ev_stage_authorize(target_company);
 return coalesce((select jsonb_agg(result order by checked_at desc) from (select checked_at,result from eva_sync.financial_checks where company_id=target_company order by checked_at desc limit 20) h),'[]'::jsonb);
end $$;
revoke all on function public.ev_financial_check(uuid,uuid),public.ev_financial_check_history(uuid) from public,anon,authenticated;
grant execute on function public.ev_financial_check(uuid,uuid),public.ev_financial_check_history(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
