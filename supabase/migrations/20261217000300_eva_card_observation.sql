begin;
create function public.eva_card_observation(c uuid,k text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if k is null or btrim(k)='' or not exists (
   select from private.eva_intelligence_customers(c,k) x join public.companies co on x.company_id=co.id
   where x.company_id=c and x.internal_id=k and co.netsuite_account='5616726'
 ) then raise insufficient_privilege; end if;
 select jsonb_build_object(
  'documents',max(p.published_at) filter(where p.source in ('invoices','creditMemos','openInvoices','openCreditMemos','salesDetails')),
  'financial',max(p.published_at) filter(where p.source in ('customerBalances','payments','paymentApplications','openInvoices','unappliedPayments')),
  'evaluated',(select max(s.evaluated_at) from private.eva_score_current s where s.company_id=c and s.customer_id=k),
  'balance',(select jsonb_build_object('value',private.eva_settlement_amount(b.payload->>'balance'),'updated',b.updated_at)
   from eva_sync.customer_balances b where b.company_id=c and b.customer_id=k and b.payload->>'customer_id'=k)
 ) into result from eva_sync.publication_pilot p where p.company_id=c;
 return result;
end $$;
revoke all on function public.eva_card_observation(uuid,text) from public,anon;
grant execute on function public.eva_card_observation(uuid,text) to authenticated;
notify pgrst,'reload schema';
commit;
