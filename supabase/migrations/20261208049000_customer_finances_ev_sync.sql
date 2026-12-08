begin;
-- Preserve legacy fallback and its authorization rules.
alter function public.load_customer_financial_summary(uuid,text) rename to load_customer_financial_summary_legacy_20261208;
revoke all on function public.load_customer_financial_summary_legacy_20261208(uuid,text) from public,anon,authenticated;
create function public.load_customer_financial_summary(target_company uuid,target_customer text)
returns table(kind text,documents jsonb,queried_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
declare found_kinds text[] := '{}'; r record;
begin
 if not coalesce(private.customer_quick_financial_access(target_company,target_customer),false) then return; end if;
 for r in
  with raw as (
   select 'invoices'::text as k,i.internal_id,i.payload,i.updated_at,1 as sign
   from eva_sync.invoices i where i.company_id=target_company and i.payload->>'customer_id'=target_customer
   union all
   select 'credits',c.internal_id,c.payload,c.updated_at,-1
   from eva_sync.credit_memos c where c.company_id=target_company and c.payload->>'customer_id'=target_customer
  ), parsed as (
   select *,case when btrim(payload->>'amount_remaining') ~ '^[+-]?(([0-9]+|[0-9]{1,3}(,[0-9]{3})+)(\.[0-9]+)?|\.[0-9]+)$'
     then eva_sync.ev_numeric(payload->>'amount_remaining') end as remaining,
     btrim(regexp_replace(lower(coalesce(payload->>'status','')), '^.*:', '')) as status_key
   from raw
  )
  select p.k,coalesce(jsonb_agg(jsonb_build_object('number',p.payload->>'document_number','id',p.internal_id,'cents',round(abs(p.remaining)*100)::bigint*p.sign) order by p.internal_id)
    filter(where (case when p.k='invoices' then p.remaining>0 else p.remaining<>0 end) and p.status_key not in ('paid in full','fully applied','voided','pagada en su totalidad','pagado en su totalidad','aplicado en su totalidad')
      and (p.k='invoices' or p.status_key in ('open','abierto','abierta'))),'[]'::jsonb) as docs,max(p.updated_at) as stamp
  from parsed p group by p.k
  having count(*) filter(where (case when p.k='invoices' then p.remaining>0 else p.remaining<>0 end) and p.status_key not in ('paid in full','fully applied','voided','pagada en su totalidad','pagado en su totalidad','aplicado en su totalidad') and (p.k='invoices' or p.status_key in ('open','abierto','abierta')))>0 and bool_and(p.remaining is not null and coalesce(upper(btrim(p.payload->>'currency')),'') in ('USD','US DOLLAR','US DOLLARS','USA DOLLAR','USA DOLLARS') and nullif(btrim(p.payload->>'document_number'),'') is not null)
 loop
  kind:=r.k; documents:=r.docs; queried_at:=r.stamp; found_kinds:=array_append(found_kinds,r.k); return next;
 end loop;
 if cardinality(found_kinds)<2 then
  return query select l.kind,l.documents,l.queried_at from public.load_customer_financial_summary_legacy_20261208(target_company,target_customer) l where not(l.kind=any(found_kinds));
 end if;
end $$;
revoke all on function public.load_customer_financial_summary(uuid,text) from public,anon,authenticated;
grant execute on function public.load_customer_financial_summary(uuid,text) to authenticated;
notify pgrst,'reload schema';
commit;
