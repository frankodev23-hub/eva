begin;
-- Same validated cuts as load_customer_financial_summary, batched over authorized hits.
create or replace function private.eva_search_open_page(c uuid, keys text[])
returns table(customer_key text, amounts jsonb)
language sql stable set search_path='' as $$
 with cuts as materialized (
   select p.source,p.run_id
   from eva_sync.publication_pilot p join eva_sync.sync_runs r
     on (r.company_id,r.source,r.id)=(p.company_id,p.source,p.run_id)
   where p.company_id=c and p.source in ('openInvoices','openCreditMemos')
     and p.published_at between now()-interval '30 minutes' and now()
     and r.status in ('validated','published') and r.expected_rows=r.received_rows
     and r.expected_rows=(p.result->>'rows')::bigint
 ), docs as (
   select 'openInvoices' src,i.internal_id,i.payload from eva_sync.invoices i
    where i.company_id=c and i.payload->>'customer_id'=any(keys)
   union all
   select 'openCreditMemos',i.internal_id,i.payload from eva_sync.credit_memos i
    where i.company_id=c and i.payload->>'customer_id'=any(keys)
 ), observed as materialized (
   select d.*,d.payload->>'customer_id' k,private.eva_settlement_amount(s.amount_remaining) remaining,
     private.eva_settlement_amount(d.payload->>'amount_remaining') normalized
   from docs d join cuts p on p.source=d.src join eva_sync.open_balance_seen s
     on (s.company_id,s.source,s.internal_id,s.last_seen_run)=(c,p.source,d.internal_id,p.run_id)
   where d.src='openCreditMemos' or not eva_sync.document_excluded(c,'invoice',d.internal_id)
 ), valid as (
   select h.k,p.source,coalesce(sum(round(abs(a.remaining)*100)),0) cents,
     coalesce(jsonb_agg(jsonb_build_object('id',a.internal_id,'cents',-round(abs(a.remaining)*100)))
       filter(where a.internal_id is not null and a.src='openCreditMemos'),'[]'::jsonb) credits
   from unnest(keys) h(k) cross join cuts p left join observed a on a.src=p.source and a.k=h.k
   group by h.k,p.source
   having bool_and(a.internal_id is null or coalesce(a.payload->>'currency'='USD' and abs(a.remaining)=abs(a.normalized)
     and a.remaining<>0 and lower(a.payload->>'status') not in ('paid in full','fully applied','voided'),false))
 )
 select v.k,jsonb_object_agg(case v.source when 'openInvoices' then 'evaInvoiceCents' else 'evaOpenCredits' end,
   case when v.source='openInvoices' then to_jsonb(v.cents) when v.credits='[]'::jsonb then v.credits
   else (select jsonb_agg(d-'id') from jsonb_array_elements(private.eva_credit_metadata(c,v.k,v.credits)) d) end)
 from valid v group by v.k
$$;
revoke all on function private.eva_search_open_page(uuid,text[]) from public,anon,authenticated,service_role;

-- Keep original ranking, role filters, signatures and grants, including delegated reads.
do $migration$
declare f record; guard text;
begin
 for f in select p.oid,p.prosrc,p.proname,n.nspname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where n.nspname in ('public','eva_demo_reads') and p.proname in ('search_customers','filtered_customer_catalog')
     and p.prosrc like '%private.eva_search_fields(%' and p.prosrc not like '%eva_search_open_page%'
 loop
   guard:=case when f.nspname='public' then 'private.eva_client_access(target_company,h.internal_id)'
     else 'eva_demo_reads.eva_client_access(demo_read_subject,target_company,h.internal_id)' end;
   if f.proname='filtered_customer_catalog' then guard:='not shared_catalog and '||guard; end if;
   execute replace(pg_get_functiondef(f.oid),f.prosrc,format($body$
     with hits as materialized (
       select q.*,row_number() over () pos from (%s) q(internal_id,fields)
     ), totals as materialized (
       select * from private.eva_search_open_page(target_company,array(
         select distinct h.internal_id from hits h where h.pos<=25 and %s
       ))
     )
     select h.internal_id,(h.fields-'evaInvoiceCents'-'evaOpenCredits')||coalesce(t.amounts,'{}'::jsonb)
     from hits h left join totals t on t.customer_key=h.internal_id order by h.pos
   $body$,rtrim(f.prosrc,E' ;\n\r\t'),guard));
 end loop;
end $migration$;
commit;
