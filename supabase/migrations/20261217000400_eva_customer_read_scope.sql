-- Consultation only. Keep the operational helpers used by deliveries, visits,
-- comments, followups and snapshot writes unchanged.
begin;
-- Classify commercial assignments here only. The operational role classifier
-- must not grant seller route, delivery, collection or editing privileges.
create function private.eva_subseller_role(name text)
returns boolean language sql immutable set search_path='' as $$
 select regexp_replace(lower(btrim(name)),'[[:space:]_-]+','','g') in
 ('subvendedor','subvendedores','subvendedora','subvendedoras','subseller','subsalesrep','vendedora','vendedoras')
$$;
revoke all on function private.eva_subseller_role(text) from public,anon,authenticated;

-- Preserve the existing administrator checks and company-scoped resolver.
-- Include the primary sub-seller in the assignment step after validation.
do $assignments$
declare fn regprocedure; ddl text; old_test text; new_test text; action text;
begin
 foreach action in array array['invite_employee_with_locations','update_employee_with_locations'] loop
   select p.oid::regprocedure into strict fn from pg_proc p where p.pronamespace='public'::regnamespace and p.proname=action;
   ddl:=replace(pg_get_functiondef(fn),chr(13),'');
   old_test:='r.id=any('||action||'.additional_role_ids)'||
     case when action='invite_employee_with_locations' then chr(10)||'      ' else ' ' end||
     'and private.role_assignment(r.name)=''sales''';
   new_test:='((r.id=any('||action||'.additional_role_ids) and private.role_assignment(r.name)=''sales'')
     or ((r.id=target_role or r.id=any('||action||'.additional_role_ids)) and private.eva_subseller_role(r.name)))';
   if strpos(ddl,old_test)=0 then raise exception 'Unexpected assignment contract %',fn; end if;
   execute replace(ddl,old_test,new_test);
 end loop;
end $assignments$;

create function private.eva_client_scope(c uuid)
returns table(portfolio boolean, rep text, locations text[])
language sql stable security definer set search_path='' as $$
  select exists (
    select from public.company_roles r where r.company_id=m.company_id
      and (r.id=m.role_id or r.id=any(m.additional_role_ids))
      and (private.role_assignment(r.name)='sales'
        or private.eva_subseller_role(r.name))
  ), nullif(p.sales_rep_key,''), p.locations
  from public.company_members m
  cross join lateral private.eva_employee_permissions(c,auth.uid()) p
  where m.company_id=c and m.user_id=auth.uid() and m.active
$$;

create function private.eva_client_keys(c uuid, loc text, seller text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select from private.eva_client_scope(c) s where
    not s.portfolio or (s.rep=seller and loc=any(s.locations)))
$$;
create function private.eva_client_access(c uuid,k text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select from public.customers x join public.companies co on co.id=x.company_id
    where x.company_id=c and x.internal_id=k and co.netsuite_account='5616726'
      and private.eva_client_keys(c,x.location_key,x.sales_rep_key))
$$;
revoke all on function private.eva_client_scope(uuid),private.eva_client_keys(uuid,text,text),
 private.eva_client_access(uuid,text) from public,anon,authenticated;
grant execute on function private.eva_client_keys(uuid,text,text) to authenticated;
alter policy customers_read on public.customers
 using (private.eva_client_keys(company_id,location_key,sales_rep_key));

-- Previously one restrictive FOR ALL policy denied SELECT to every driver.
-- Keep its write predicate, additionally requiring a visible customer.
drop policy customer_eva_details_field_scope on public.customer_eva_details;
create policy eva_details_read_scope on public.customer_eva_details as restrictive
 for select to authenticated using (exists(select from public.customers c
   where c.company_id=customer_eva_details.company_id and c.internal_id=customer_eva_details.customer_id));
create policy eva_details_add_scope on public.customer_eva_details as restrictive
 for insert to authenticated with check (private.field_workspace(company_id) in ('management','other','seller')
   and exists(select from public.customers c where c.company_id=customer_eva_details.company_id
     and c.internal_id=customer_eva_details.customer_id));
create policy eva_details_edit_scope on public.customer_eva_details as restrictive
 for update to authenticated using (private.field_workspace(company_id) in ('management','other','seller')
   and exists(select from public.customers c where c.company_id=customer_eva_details.company_id
     and c.internal_id=customer_eva_details.customer_id));
create policy eva_details_delete_scope on public.customer_eva_details as restrictive
 for delete to authenticated using (private.field_workspace(company_id) in ('management','other','seller')
   and exists(select from public.customers c where c.company_id=customer_eva_details.company_id
     and c.internal_id=customer_eva_details.customer_id));
create policy eva_billing_portfolio on public.billing_invoices as restrictive
 for select to authenticated using (private.eva_client_keys(company_id,null,null)
   or exists(select from public.customers c where c.company_id=billing_invoices.company_id
     and c.internal_id=billing_invoices.customer_id));
create policy eva_snapshot_portfolio on public.customer_financial_snapshots as restrictive
 for select to authenticated using (exists(select from public.customers c where
 c.company_id=customer_financial_snapshots.company_id and c.internal_id=customer_financial_snapshots.customer_id));

create or replace function private.eva_intelligence_customers(c uuid,customer text)
returns setof public.customers language plpgsql stable set search_path='' as $$
declare s record;
begin
 select * into s from private.eva_client_scope(c);
 if not found then raise insufficient_privilege; end if;
 return query select x.* from public.customers x where x.company_id=c
   and (customer is null or x.internal_id=customer)
   and (not s.portfolio or (s.rep=x.sales_rep_key and x.location_key=any(s.locations)));
end $$;

create function public.eva_customer_payments(c uuid,k text,page integer)
returns table(id text,reference text,paid_on date,amount numeric,currency text,status text)
language plpgsql stable security definer set search_path='' set statement_timeout='8s' as $$
begin
 if not private.eva_client_access(c,k) then raise insufficient_privilege; end if;
 if page is null or page not between 0 and 10000 then raise invalid_parameter_value; end if;
 return query
 select p.internal_id,p.payload->>'document_number',private.legacy_route_date(p.payload->>'transaction_date'),
   eva_sync.ev_numeric(p.payload->>'amount'),p.payload->>'currency',p.payload->>'status'
 from eva_sync.payments p
 where p.company_id=c and p.payload->>'customer_id'=k
   and not eva_sync.document_excluded(c,'payment',p.internal_id)
 order by 3 desc nulls last,p.internal_id limit 26 offset page*25;
end $$;
revoke all on function public.eva_customer_payments(uuid,text,integer) from public,anon;
grant execute on function public.eva_customer_payments(uuid,text,integer) to authenticated;

-- Historical rows without an ID are admissible for a portfolio only if
-- the name identifies exactly one customer across the entire company.
create function private.eva_client_document(c uuid,doc jsonb)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare s record; k text:=nullif(btrim(doc->>'customerId'),''); name_key text;
begin
 select * into s from private.eva_client_scope(c);
 if not found then return false; end if;
 if not s.portfolio then return true; end if;
 if k is null and doc->>'id' ~ '^[0-9]{1,18}$' then
   select h.customer_id::text into k from eva_compact.sales_details_header h
     where h.company_id=c and h.doc=(doc->>'id')::bigint;
 end if;
 if k is null then
   name_key:=nullif(private.followup_name_key(doc->>'customer'),'');
   select min(x.internal_id) into k from public.customers x
     where x.company_id=c and name_key in (private.followup_name_key(x.fields->>'Name'),
       private.followup_name_key(x.fields->>'Company Name')) having count(*)=1;
 end if;
 return exists(select from public.customers x where x.company_id=c and x.internal_id=k
   and x.location_key=any(s.locations) and x.sales_rep_key=s.rep);
end $$;
revoke all on function private.eva_client_document(uuid,jsonb) from public,anon,authenticated;

-- Route changes still use the original document resolver with operational scope.
do $copy$
begin
 execute replace(pg_get_functiondef('private.eva_exact_document_rows(uuid,text,text)'::regprocedure),
   'FUNCTION private.eva_exact_document_rows(', 'FUNCTION private.eva_client_exact_rows(');
end $copy$;
revoke all on function private.eva_client_exact_rows(uuid,text,text) from public,anon,authenticated;

-- Apply narrow replacements only to reviewed stable readers. Signature, grants,
-- output redaction, company predicates and field projections stay in place.
do $readers$
declare r record; fn regprocedure; current_fn regprocedure; ddl text;
begin
 for r in select * from (values
   (0,'public','eva_catalog_filtered',$old$and (viewer.workspace='management' or (viewer.workspace='seller' and c.sales_rep_key=viewer.rep and c.location_key=any(viewer.locations))
      or (viewer.workspace='other' and (shared_catalog or c.location_key=any(viewer.locations))))$old$,$new$and (not viewer.portfolio or (c.sales_rep_key=viewer.rep and c.location_key=any(viewer.locations)))$new$),
   (1,'public','filtered_customer_catalog',$old$and (viewer.workspace='management' or (viewer.workspace='seller' and c.sales_rep_key=viewer.rep and c.location_key=any(viewer.locations))
      or (viewer.workspace='other' and (shared_catalog or c.location_key=any(viewer.locations))))$old$,$new$and (not viewer.portfolio or (c.sales_rep_key=viewer.rep and c.location_key=any(viewer.locations)))$new$),
   (2,'public','customer_catalog_filter_options',$old$and (viewer.workspace='management' or (viewer.workspace='seller' and c.sales_rep_key=viewer.rep and c.location_key=any(viewer.locations))
      or (viewer.workspace='other' and (shared_catalog or c.location_key=any(viewer.locations))))$old$,$new$and (not viewer.portfolio or (c.sales_rep_key=viewer.rep and c.location_key=any(viewer.locations)))$new$),
   (3,'public','customer_dashboard_counts',$old$and (viewer.workspace='management' or (viewer.workspace='seller' and c.sales_rep_key=viewer.rep and c.location_key=any(viewer.locations))
      or (viewer.workspace='other' and (full_catalog or c.location_key=any(viewer.locations))))$old$,$new$and (not viewer.portfolio or (c.sales_rep_key=viewer.rep and c.location_key=any(viewer.locations)))$new$),
   (4,'public','resolve_sales_customer',$old$and (viewer.workspace='management' or (viewer.workspace='seller' and c.sales_rep_key=viewer.rep)
      or (viewer.workspace='other' and c.location_key=any(viewer.locations)))$old$,$new$and (not viewer.portfolio or (c.sales_rep_key=viewer.rep and c.location_key=any(viewer.locations)))$new$),
   (5,'private','catalog_customer_page',$old$and (not full_access and private.general_sales_locations(target_company) is null and private.field_workspace(target_company) in ('management','other') or private.can_read_customer(c.company_id, c.location_key, c.sales_rep_key))$old$,$new$and private.eva_client_keys(c.company_id,c.location_key,c.sales_rep_key)$new$),
   (6,'public','eva_customer_comment_history',$old$private.can_read_customer($old$,$new$private.eva_client_keys($new$),
   (7,'public','eva_commercial_read',$old$p where p.workspace<>'driver'$old$,$new$p$new$),
   (8,'public','eva_commercial_read',$old$private.eva_employee_customer_keys(c,auth.uid(),$old$,$new$private.eva_client_keys(c,$new$),
   (9,'public','eva_history_page',$old$private.customer_quick_financial_access(c,k) and
   (private.field_workspace(c) in ('seller','management') or (private.field_workspace(c)<>'driver' and
   exists(select from private.eva_employee_permissions(c,auth.uid()) p where p.billing or p.collections)))$old$,$new$private.eva_client_access(c,k)$new$),
   (10,'public','eva_customer_document_page',$old$and (private.field_workspace(c) in ('seller','management')
        or (private.field_workspace(c)<>'driver'
          and exists(select from private.eva_employee_permissions(c,auth.uid()) p where p.collections)))
      and private.customer_quick_financial_access(c,k)$old$,$new$and private.eva_client_access(c,k)$new$),
   (11,'private','eva_invoice_document_filtered',$old$and (private.field_workspace(c) in ('seller','management')
        or (private.field_workspace(c)<>'driver'
          and exists(select from private.eva_employee_permissions(c,auth.uid()) p where (p.collections or p.billing))))
      and private.customer_quick_financial_access(c,k)$old$,$new$and private.eva_client_access(c,k)$new$),
   (12,'public','eva_customer_document_page',$old$(private.general_sales_locations(c) is null or private.general_sales_location_allowed(c,s.doc->>'location'))$old$,$new$true$new$),
   (13,'private','eva_invoice_document_filtered',$old$(private.general_sales_locations(c) is null or private.general_sales_location_allowed(c,s.doc->>'location'))$old$,$new$true$new$),
   (14,'public','eva_customer_document_history',$old$where private.field_workspace(c) in ('seller','management')$old$,$new$where private.eva_client_access(c,k)$new$),
   (15,'public','eva_customer_commercial_months',$old$and private.field_workspace(c) in ('seller','management')$old$,$new$$new$),
   (16,'public','eva_customer_commercial_months',$old$eva_compact.eva_report_rows(c,first_day,last_day)$old$,$new$eva_compact.eva_visible_invoice_rows(c,first_day,last_day,true,null)$new$),
   (17,'public','read_eva_customer_documents',$old$and private.field_workspace(target_company) in ('seller','management')$old$,$new$$new$),
   (18,'public','read_eva_customer_documents',$old$and (private.general_sales_locations(target_company) is null or private.general_sales_location_allowed(target_company,a.document->>'location'))$old$,$new$$new$),
   (19,'public','eva_customer_commercial_months',$old$private.customer_quick_financial_access($old$,$new$private.eva_client_access($new$),
   (20,'public','eva_customer_open_credit_status',$old$private.customer_quick_financial_access($old$,$new$private.eva_client_access($new$),
   (21,'public','eva_customer_product_history',$old$private.customer_quick_financial_access($old$,$new$private.eva_client_access($new$),
   (22,'public','eva_customer_sales_today',$old$private.customer_quick_financial_access($old$,$new$private.eva_client_access($new$),
   (23,'public','read_eva_customer_documents',$old$private.customer_quick_financial_access($old$,$new$private.eva_client_access($new$),
   (24,'public','read_eva_customer_products',$old$private.customer_quick_financial_access($old$,$new$private.eva_client_access($new$),
   (25,'public','can_read_customer_finances',$old$private.customer_quick_financial_access($old$,$new$private.eva_client_access($new$),
   (26,'public','load_customer_financial_summary',$old$private.customer_quick_financial_access($old$,$new$private.eva_client_access($new$),
   (27,'public','eva_receivables_portfolio',$old$if viewer.access_level not in ('owner','admin') and coalesce(cardinality(viewer.locations),0)=0 then
    raise exception using errcode='42501', message='No tienes locaciones autorizadas.';
  end if;$old$,$new$$new$),
   (28,'public','eva_receivables_portfolio',$old$(viewer.access_level in ('owner','admin') or x.location_key=any(viewer.locations))$old$,$new$private.eva_client_keys(c,x.location_key,x.sales_rep_key)$new$),
   (29,'public','eva_receivables_delivery_plan',$old$(viewer.access_level in ('owner','admin') or x.location_key=any(viewer.locations))$old$,$new$private.eva_client_keys(c,x.location_key,x.sales_rep_key)$new$),
   (30,'public','eva_receivables_delivery_plan',$old$is null or
    (viewer.access_level not in ('owner','admin') and coalesce(cardinality(viewer.locations),0)=0) then$old$,$new$is null then$new$),
   (31,'public','eva_receivables_notices',$old$(v.access_level in ('owner','admin') or x.location_key=any(v.locations))$old$,$new$private.eva_client_keys(c,x.location_key,x.sales_rep_key)$new$),
   (32,'public','eva_receivables_notices',$old$private.can_read_customer($old$,$new$private.eva_client_keys($new$),
   (33,'public','eva_ops_search',$old$and (p.manager or (x.internal_id is not null and x.location_key=any(p.locations)
        and case p.scope when 'billing' then p.billing when 'collections' then p.collections
          when 'sales' then case when private.general_sales_locations(c) is not null
            then private.general_sales_location_allowed(c,d.doc->>'location')
            else p.seller and x.sales_rep_key=p.sales_rep_key and
              (nullif(btrim(d.doc->>'seller'),'') is null or private.location_key(d.doc->>'seller')=p.sales_rep_key) end
          else false end))$old$,$new$and (private.eva_client_keys(c,x.location_key,x.sales_rep_key)
        and (x.internal_id is not null or p.manager))$new$),
   (34,'private','eva_client_exact_rows',$old$and (p.manager or (x.internal_id is not null and x.location_key=any(p.locations)
        and case p.scope when 'billing' then p.billing when 'collections' then p.collections
          when 'sales' then case when private.general_sales_locations(c) is not null
            then private.general_sales_location_allowed(c,d.doc->>'location')
            else p.seller and x.sales_rep_key=p.sales_rep_key and
              (nullif(btrim(d.doc->>'seller'),'') is null or private.location_key(d.doc->>'seller')=p.sales_rep_key) end
          else false end))$old$,$new$and (private.eva_client_keys(c,x.location_key,x.sales_rep_key)
        and (x.internal_id is not null or p.manager))$new$),
   (35,'public','eva_ops_search',$old$select d.*,p.manager,p.scope,x.internal_id customer_id,x.fields,$old$,$new$select d.*,p.manager,p.scope,x.internal_id customer_id,x.fields,
      (p.manager or (p.billing and x.location_key=any(p.locations))) as can_route,$new$),
   (36,'private','eva_client_exact_rows',$old$select d.*,p.manager,p.scope,x.internal_id customer_id,x.fields,$old$,$new$select d.*,p.manager,p.scope,x.internal_id customer_id,x.fields,
      (p.manager or (p.billing and x.location_key=any(p.locations))) as can_route,$new$),
   (37,'public','eva_ops_search',$old$coalesce(a.scope='billing' and$old$,$new$coalesce(a.can_route and a.scope='billing' and$new$),
   (38,'private','eva_client_exact_rows',$old$coalesce(a.scope='billing' and$old$,$new$coalesce(a.can_route and a.scope='billing' and$new$),
   (39,'public','eva_document_print_detail',$old$and (p.access_level in ('owner','admin') or (x.location_key=any(p.locations) and
        case when context='collections' then p.collections
          when private.general_sales_locations(c) is not null then private.general_sales_location_allowed(c,h.warehouse)
          when private.eva_sales_seller(c) then x.sales_rep_key=p.sales_rep_key and
            (h.seller_name is null or private.location_key(h.seller_name)=p.sales_rep_key)
          when context='general' then p.collections and not p.billing
          else false end))$old$,$new$and private.eva_client_keys(c,x.location_key,x.sales_rep_key)$new$),
   (40,'eva_compact','eva_report_rows',$old$if cardinality(scoped_locations)=0 then return; end if;$old$,$new$$new$),
   (41,'eva_compact','eva_report_rows',$old$where private.location_key(r.invoice->>'location')=any(scoped_locations);$old$,$new$where private.eva_client_document(target_company,r.invoice);$new$),
   (42,'eva_compact','eva_report_rows',$old$first_day,last_day,management,seller) r;$old$,$new$first_day,last_day,management,seller) r
    where private.eva_client_document(target_company,r.invoice);$new$),
   (43,'public','eva_sales_summary',$old$if private.general_sales_locations(target_company) is not null then$old$,$new$if private.general_sales_locations(target_company) is not null or
    exists(select from private.eva_client_scope(target_company) s where s.portfolio) then$new$),
   (44,'public','read_eva_sales_archive',$old$and private.eva_archive_document_access(target_company,a.document,'invoice')$old$,$new$and (private.general_sales_locations(target_company) is not null
        or private.eva_archive_document_access(target_company,a.document,'invoice'))
      and private.eva_client_document(target_company,a.document)$new$),
   (45,'public','read_eva_sales_archive',$old$where private.general_sales_location_allowed(target_company,i->>'location')$old$,$new$where private.eva_client_document(target_company,i)$new$),
   (46,'public','read_eva_seller_sales_archive',$old$WHERE (private.general_sales_locations(target_company) is null or private.general_sales_location_allowed(target_company,e.invoice->>'location')) AND NOT eva_sync.document_excluded(target_company,'invoice',e.invoice->>'id')$old$,$new$WHERE private.eva_client_document(target_company,e.invoice) AND NOT eva_sync.document_excluded(target_company,'invoice',e.invoice->>'id')$new$),
   (47,'public','load_customer_financial_summary_pre2886',$old$private.customer_quick_financial_access($old$,$new$private.eva_client_access($new$),
   (48,'public','load_customer_financial_summary_legacy_20261208',$old$private.customer_quick_financial_access($old$,$new$private.eva_client_access($new$),
   (49,'public','read_eva_personal_sales_reporting',$old$private.followup_name_key(a.document->>'seller')=rep$old$,$new$private.followup_name_key(a.document->>'seller')=rep and private.eva_client_document(target_company,a.document)$new$),
   (50,'public','read_eva_personal_sales_reporting',$old$private.followup_name_key(i->>'seller')=rep$old$,$new$private.followup_name_key(i->>'seller')=rep and private.eva_client_document(target_company,i)$new$),
   (51,'public','eva_ops_search',$old$when lookup_context in ('billing','sales','collections') then lookup_context$old$,$new$when lookup_context='billing' and p.billing then 'billing'
        when lookup_context='collections' and p.collections then 'collections'
        when lookup_context='sales' and (p.workspace in ('seller','management')) then 'sales'$new$),
   (52,'private','eva_client_exact_rows',$old$when lookup_context in ('billing','sales','collections') then lookup_context$old$,$new$when lookup_context='billing' and p.billing then 'billing'
        when lookup_context='collections' and p.collections then 'collections'
        when lookup_context='sales' and (p.workspace in ('seller','management')) then 'sales'$new$),
   (53,'public','eva_customer_invoice_evidence_page',$old$private.eva_exact_document_rows($old$,$new$private.eva_client_exact_rows($new$),
   (54,'public','eva_find_documents',$old$private.eva_exact_document_rows($old$,$new$private.eva_client_exact_rows($new$),
   (55,'public','eva_exact_document_detail',$old$private.eva_exact_document_rows($old$,$new$private.eva_client_exact_rows($new$),
   (56,'public','eva_document_print_detail',$old$private.eva_exact_document_rows($old$,$new$private.eva_client_exact_rows($new$),
   (57,'public','ev_customer_reconciliation',$old$private.customer_quick_financial_access($old$,$new$private.eva_client_access($new$),
   (58,'public','eva_customer_sales_today',$old$eva_compact.eva_report_rows(target_company,today,today)$old$,$new$eva_compact.eva_visible_invoice_rows(target_company,today,today,true,null)$new$),
   (59,'public','credit_customer_choices',$old$and private.can_manage_credit_products(target_company)$old$,$new$and private.can_manage_credit_products(target_company)
    and private.eva_client_keys(target_company,c.location_key,c.sales_rep_key)$new$),
   (60,'public','billing_route_customer_details',$old$and c.internal_id = m.internal_id$old$,$new$and c.internal_id = m.internal_id
      and private.eva_client_keys(target_company,c.location_key,c.sales_rep_key)$new$),
   (61,'public','receivables_customer_assignments',$old$select q.name, c.fields from requested$old$,$new$select q.name,c.location_key,c.sales_rep_key,c.fields from requested$new$),
   (62,'public','receivables_customer_assignments',$old$(v.unrestricted or max(m.fields->>'Customer Location')=any(v.locations))$old$,$new$bool_and(private.eva_client_keys(target_company,m.location_key,m.sales_rep_key))$new$),
   (63,'public','load_receivables_snapshot',$old$where viewer_scope='business' or m.location=any(array_append(viewer.additional_locations,viewer.customer_location))$old$,$new$where private.eva_client_document(target_company,jsonb_build_object('customer',entry.value->>'name'))$new$),
   (64,'public','read_eva_billing_documents',$old$order by r.invoice_day,r.kind,r.id$old$,$new$where private.eva_client_document(target_company,r.doc)
  order by r.invoice_day,r.kind,r.id$new$),
   (65,'public','eva_catalog_filtered',$old$private.customer_catalog_scope(target_company)$old$,$new$private.eva_client_scope(target_company)$new$),
   (66,'public','filtered_customer_catalog',$old$private.customer_catalog_scope(target_company)$old$,$new$private.eva_client_scope(target_company)$new$),
   (67,'public','customer_dashboard_counts',$old$private.customer_catalog_scope(target_company)$old$,$new$private.eva_client_scope(target_company)$new$),
   (68,'public','customer_catalog_filter_options',$old$private.customer_catalog_scope(target_company)$old$,$new$private.eva_client_scope(target_company)$new$),
   (69,'public','resolve_sales_customer',$old$private.customer_catalog_scope(target_company)$old$,$new$private.eva_client_scope(target_company)$new$)
 ) patch(ordinal,ns,reader,before_text,after_text) order by ns,reader,ordinal
 loop
   select p.oid::regprocedure into strict current_fn from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname=r.ns and p.proname=r.reader and p.provolatile='s';
   if fn is distinct from current_fn then
     if fn is not null then execute ddl; end if;
     fn:=current_fn;
     ddl:=replace(pg_get_functiondef(fn),chr(13),'');
   end if;
   if strpos(ddl,r.before_text)=0 then raise exception 'Unexpected reader %',fn; end if;
   ddl:=replace(ddl,r.before_text,r.after_text);
 end loop;
 execute ddl;
end $readers$;
notify pgrst,'reload schema';
commit;