begin;
create table eva_sync.unapplied_payment_audit (
 id bigint generated always as identity primary key,
 company_id uuid not null, payment_id text not null,
 changed_at timestamptz not null default clock_timestamp(),
 reason text not null, previous_state jsonb, new_state jsonb
);
alter table eva_sync.unapplied_payment_audit enable row level security;
revoke all on eva_sync.unapplied_payment_audit from public,anon,authenticated;
create function eva_sync.ev_audit_unapplied() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if TG_OP='INSERT' then
 insert into eva_sync.unapplied_payment_audit(company_id,payment_id,reason,new_state) values(new.company_id,new.payment_id,'insert',to_jsonb(new));
 elsif old.active is distinct from new.active or old.payload is distinct from new.payload then
 insert into eva_sync.unapplied_payment_audit(company_id,payment_id,reason,previous_state,new_state) values(new.company_id,new.payment_id,case when not new.active and old.active then 'deactivated' when new.active and not old.active then 'reactivated' else 'updated' end,to_jsonb(old),to_jsonb(new));
 end if;
 return new;
end $$;
revoke all on function eva_sync.ev_audit_unapplied() from public,anon,authenticated;
create trigger ev_unapplied_audit after insert or update on eva_sync.unapplied_payments for each row execute function eva_sync.ev_audit_unapplied();
-- Absence is not proof of settlement. Keep a review queue, scoped by company.
create view eva_sync.ev_unapplied_review as
select p.company_id,p.payment_id,p.customer_id,p.payload,p.updated_at,p.last_seen_run,s.run_id as latest_run,s.published_at
from eva_sync.unapplied_payments p join eva_sync.publication_pilot s on s.company_id=p.company_id and s.source='unappliedPayments'
where p.active and p.last_seen_run is distinct from s.run_id;
revoke all on eva_sync.ev_unapplied_review from public,anon,authenticated;
-- Operator-only confirmation after checking the exact NetSuite record. Compare-and-set under source lock.
create function eva_sync.ev_confirm_unapplied_zero(target_company uuid,target_payment text,expected_updated_at timestamptz,expected_run uuid) returns boolean language plpgsql set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended(target_company::text||':unappliedPayments',0));
 update eva_sync.unapplied_payments p set active=false,updated_at=clock_timestamp()
 where p.company_id=target_company and p.payment_id=target_payment and p.active and p.updated_at=expected_updated_at
 and exists(select 1 from eva_sync.publication_pilot s where s.company_id=p.company_id and s.source='unappliedPayments' and s.run_id=expected_run and p.last_seen_run is distinct from s.run_id);
 return found;
end $$;
revoke all on function eva_sync.ev_confirm_unapplied_zero(uuid,text,timestamptz,uuid) from public,anon,authenticated;
-- Existing customer RPC must not silently omit retained active payments.
create or replace function public.load_customer_financial_summary(target_company uuid,target_customer text) returns table(kind text,documents jsonb,queried_at timestamptz) language plpgsql stable security definer set search_path='' as $$
begin
 if not coalesce(private.customer_quick_financial_access(target_company,target_customer),false) then return; end if;
 return query select * from public.load_customer_financial_summary_pre2886(target_company,target_customer);
 return query select 'unappliedPayments'::text,coalesce((select jsonb_agg(jsonb_build_object('number',p.payload->>'payment_number','id',p.payment_id,'cents',-round((p.payload->>'unapplied_amount')::numeric*100)::bigint,'pending_verification',p.last_seen_run is distinct from s.run_id)) from eva_sync.unapplied_payments p where p.company_id=target_company and p.customer_id=target_customer and p.active),'[]'::jsonb),s.published_at from eva_sync.publication_pilot s where s.company_id=target_company and s.source='unappliedPayments';
end $$;
notify pgrst,'reload schema';
commit;
