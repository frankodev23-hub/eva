begin;
-- Compile pinned STABLE read projections into a private namespace.
-- All references are explicit parameters, never session identities.
create schema eva_demo_reads;
revoke all on schema eva_demo_reads from public,anon,authenticated,service_role;
do $compile$
declare
 names text[]:=array['private.assigned_driver_customers',
'private.billing_access',
'private.can_manage_route_catalog',
'private.can_read_customer',
'private.company_access',
'private.eva_billing_synced_invoice',
'private.eva_client_scope',
'private.eva_client_document',
'private.eva_client_keys',
'private.catalog_customer_page',
'private.eva_client_access',
'private.eva_dispatch_scope',
'private.eva_driver_future_sheets',
'private.eva_logistics_location',
'private.eva_sales_seller',
'private.eva_sales_locations',
'eva_compact.kpi_cells',
'eva_compact.kpi_composed',
'eva_compact.kpi_personalized',
'private.eva_unlocated_vehicle_visible',
'private.field_workspace',
'private.customer_catalog_scope',
'private.customer_quick_financial_access',
'private.general_sales_locations',
'private.general_sales_location_allowed',
'private.is_location_admin',
'private.receivables_snapshot_scope',
'private.sales_visit_access',
'private.eva_archive_document_access',
'private.seller_portfolio',
'public.business_dashboard',
'public.company_customer_locations',
'public.company_sales_reps',
'public.customer_catalog_filter_options',
'public.customer_dashboard_counts',
'public.driver_delivery_stops',
'public.driver_route_dates',
'public.driver_route_day',
'public.eva_admin_can_view_sync',
'public.eva_admin_activity',
'public.eva_billing_driver_options',
'public.eva_client_list',
'public.eva_customer_document_page',
'public.eva_customer_document_history',
'public.eva_customer_payments',
'public.eva_delivery_detail',
'public.eva_driver_activity',
'public.eva_driver_inbox',
'public.eva_logistics_catalog',
'public.eva_logistics_routes',
'public.eva_ops_search',
'public.eva_receivables_slice',
'public.eva_route_collections',
'public.eva_sales_live_status',
'public.eva_seller_sales_health',
'public.filtered_customer_catalog',
'public.list_route_catalog_by_territory',
'public.eva_logistics_picker',
'public.load_customer_financial_summary_legacy_20261208',
'public.load_customer_financial_summary_pre2886',
'public.load_customer_financial_summary',
'public.eva_seller_customer_metrics',
'public.read_eva_billing_documents',
'public.read_eva_sales_archive',
'eva_compact.eva_visible_invoice_rows',
'eva_compact.eva_report_rows',
'eva_compact.eva_report_page_rows',
'eva_compact.eva_sales_summary_detail',
'public.eva_customer_commercial_months',
'public.eva_sales_page',
'public.eva_sales_summary',
'public.eva_sales_trend',
'public.search_customers',
'private.assigned_driver_stop_customer',
'public.can_read_customer_finances',
'public.driver_stop_seller',
'public.ev_customer_reconciliation',
'public.eva_customer_open_credit_status',
'public.eva_customer_product_history',
'public.eva_delivery_edit_state',
'public.eva_driver_rep_contact',
'public.eva_route_driver_metadata',
'public.eva_sales_products',
'public.load_driver_stop_finances',
'public.eva_driver_stop_card',
'public.eva_dispatch_candidates'];
 hashes text[]:=array['ff6f46436f0c4142e090eef288a939fc',
'35cd7871e9962a14fd0d2594f0e0cab5',
'9421a5febbf677ec2a707931bf669518',
'16cb96e179eccf1b2e4a3e2556ccb153',
'75f0a439b7fd5fe21312935980567ce9',
'9fc8207ba31359a9bbf16dbbda02d1a8',
'8ac5255ecc5a7ad071f9041e2a6a9093',
'734a2ab41b229bc1ca3ede193ce168d2',
'95bc05bcbf25ee9e2e1cd5f57f201903',
'45523497a394d596cdc3f15cc939746f',
'1ae6637d82dd7d9df76dbef14c429e13',
'fb61bd9e111679f4fd956a0b78a9251e',
'969b097a484f3447c396f0d88608d458',
'3a1336a395598d94df056dc93e26a1b1',
'7d4eab5572eb016351e19a7bfb7bf342',
'f9e8b0f829fe17b95995e3c1589450d7',
'ab197ed416fa71d149f1179cc230d79f',
'f2427567c92d6b57a6edddfff5097d0b',
'77ec1879785e1876fd4a06887f8bc847',
'017743b00d9d8fa516c6a7c19431d5a9',
'6a3cd409a0713efb56b7d20a8ce4ba25',
'090802c7979a049087e96230190c6012',
'c63e9708f7253b14be3eaf9f0865766c',
'34f44ba4aad33539c9e271abb574ace8',
'c3f9dbe17900741926d3ac29d37181e8',
'b197a76bec8af52b8985613ba1dafaae',
'4819c833c24e3d2dadc90d93651be4f3',
'2c94f7a77acbca3505b13c990869c264',
'931f440d6e54706231f280a879e8772d',
'd8c9b8891cb93e37a7b0de0af492cc4d',
'edcf619b46936dbd4e58ca6f377a4096',
'025bc92376a129f00600ab3b2b358e60',
'187063faec91426dffb5790bea270104',
'6a5a5ed0c8afed5f547e2644a5c7d232',
'6a97187672794262b2ec2dd9bb31d284',
'f6e5c15a912daa2f147d06c5d4ace3a6',
'42d32bc178fa9958b68d1e7e0ffaabf0',
'787a21477af1ff85bd7900e6393b0aad',
'24f8d84c01ebb68c51caf95dd334b0be',
'645d3d2beaae0f94b74c3122ff3168c6',
'bc61d2db9c16a58f1382484914784c32',
'cf188569c49175095e3c6a6ad9ddf527',
'eec46b6946683f560020a41745dd8040',
'2eeb0793051900271b5c1293b5558395',
'fec496dc6e54e071cddc1d3a0afa27a5',
'7ee2f477080b53d6d95e69f8c682699d',
'3e52d8c28707fa87c5ce157d20adf7ac',
'b6b17ea9401683144fc189f84d0f1fe3',
'cf20f0518d9456ed45190623645b638e',
'4e08e84e0e4525f718f28ee03766822d',
'746f8f96399d6c2c03738f3223a7651d',
'3eb44519e3eaa4345e4d4ef5fe183a8a',
'd08d710915ed0680ee7b4e809adde691',
'9c983dc1ead11c13f2352c5de6c0659c',
'0f1310727f81e577d49f145964da42d3',
'bed1cad8ece2519f37b65d362f7b9c6c',
'9a291b5054792e929bfa7302152c18e2',
'fbfb8aa8f727577dd1284eae6cc6d44c',
'bd0c65a114625fa028ad00b3a3d1d192',
'e671ead2f1a9f94fedb74b3345048a3d',
'ed8af6eb8351584c51d9e08a6a50e8b8',
'a176f0d4b5952001041cdd7bc1ea3fa5',
'5d80084eeef94f29526ee56f7ec4db0b',
'bc64c4d0318ea145b069b6ed09e623c1',
'7f12b155581101bea864ac4e198d8039',
'3703e95f62fbddb984fdac33c73b115f',
'908c82a978cc00b59487db8b228064cf',
'4e3f1c0590688c2c6140a7199f6a5c92',
'ff993461844ce97c472d36755f69fba4',
'8b3974f62ce309baa89e47b666980f18',
'd39232b6116f46394fa937e4dc7725b7',
'de205f8ad2c7dec9ed0f61e04ac28d3d',
'b2eb722c0ecbefb3d6718b7cb85344dd',
'd1c7b4a862fdd5a3b8830fd4486f881e',
'cd53aceb4ec4ffd1e416f78802f74f2a',
'16de51085441a009f28b4905615dde4a',
'403791bfad6c7ca96877cb678c9e9897',
'ccaa3c4f72c738bfe6aca89edc41e0e2',
'0459dd92b4ac039417650e82b002cc7c',
'0592ef73a150434dfde7aad88b68af16',
'5dfebdb8c1ab6d556d8655a7fbeef068',
'68475bc93d4e4a3bf6f8ff05e110d006',
'6ba1c5ab36c34158c93a7b041baca2b5',
'07580349bee2751430fe7aca799dffd6',
'93535b92cede11c999b09b2eb8ebc5e8',
'092513ef53332be3d34c4321d0a54145'];
 n text; def text; pos int; dep text;
begin
 for pos in 1..cardinality(names) loop
  n:=names[pos];
  select pg_get_functiondef(p.oid) into strict def from pg_proc p join pg_namespace s on s.oid=p.pronamespace
   where s.nspname||'.'||p.proname=n and p.provolatile='s' and p.prokind='f';
  if md5(def)<>hashes[pos] then raise exception 'Version mismatch %',n;end if;
  for j in reverse 16..1 loop
   def:=regexp_replace(def,'\$'||j||'\M','$'||(j+1),'g');
  end loop;
  def:=regexp_replace(def,'auth\.uid\(\)','demo_read_subject','gi');
  def:=replace(def,n||'(', 'eva_demo_reads.'||split_part(n,'.',2)||'(demo_read_subject uuid, ');
  foreach dep in array names loop
   def:=regexp_replace(def,'\m'||replace(dep,'.','\.')||'\s*\(','eva_demo_reads.'||split_part(dep,'.',2)||'(demo_read_subject, ','gi');
  end loop;
  def:=replace(def,'demo_read_subject, )','demo_read_subject)');
  def:=replace(def,'demo_read_subject uuid, )','demo_read_subject uuid)');
  execute def;
 end loop;
end $compile$;
revoke all on all functions in schema eva_demo_reads from public,anon,authenticated,service_role;
create table if not exists private.eva_demo_read_profiles(
 guest uuid primary key references private.eva_demo_guest(id) on delete cascade,
 company uuid not null,profile text not null,role_id uuid not null,source_member uuid not null,
 credential bytea not null,valid_until timestamptz not null, unique(company,profile)
);
alter table private.eva_demo_read_profiles enable row level security;
revoke all on private.eva_demo_read_profiles from public,anon,authenticated,service_role;
-- No JWT or membership is issued. Only static, company-bound read projections.
create or replace function public.eva_demo_read(ticket text,op text,args jsonb default '{}')
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 v record; cid uuid; profile text; result jsonb;
begin
 if length(ticket) is distinct from 64 or octet_length(args::text)>32768 then raise insufficient_privilege; end if;
 select g.id,g.email,g.company_id,p.profile,p.source_member,r.id role_id,r.name,r.access_level,
   m.sales_rep,m.customer_location,m.additional_locations,co.name company_name,co.netsuite_account
 into v from private.eva_demo_guest g join private.eva_demo_read_profiles p on p.guest=g.id and p.company=g.company_id
 join public.companies co on co.id=g.company_id and co.netsuite_account='5616726'
 join public.company_roles r on r.company_id=p.company and r.id=p.role_id and lower(r.name)=lower(g.role_name)
 join public.company_members m on m.company_id=p.company and m.user_id=p.source_member and m.active
 join public.company_roles source on source.company_id=p.company and source.id=m.role_id
 where g.session_hash=extensions.digest(ticket,'sha256') and g.session_end>now() and g.enabled and g.revoked_at is null
 and least(g.expires_at,p.valid_until)>now() and g.expires_at is not null
 and g.email=p.profile||'_demo@cadimportinc.com' and p.credential=extensions.digest(g.password_hash,'sha256')
 and case when p.profile in ('vendedor','conductor','facturacion','cobranzas') then m.role_id=p.role_id and cardinality(m.additional_role_ids)=0
          when p.profile in ('admin','ventas') then source.access_level='owner' else false end;
 if not found then raise insufficient_privilege;end if;
 cid:=v.company_id;profile:=v.profile;
 if coalesce(args->>'target_company',cid::text)<>cid::text or coalesce(args->>'c',cid::text)<>cid::text then raise insufficient_privilege;end if;
 if op='profile' then
   return jsonb_build_object('id',v.id,'email',v.email,'profile',profile,
    'company',jsonb_build_object('id',cid,'name',v.company_name,'netsuite_account',v.netsuite_account),
    'role',jsonb_build_object('id',v.role_id,'name',v.name,'access_level',v.access_level),
    'member',jsonb_build_object('company_id',cid,'user_id',v.id,'email',v.email,'role_id',v.role_id,'active',true,
       'department_id',null,'operational_roles','[]'::jsonb,'additional_role_ids','[]'::jsonb,
       'sales_rep',case when profile='vendedor' then v.sales_rep end,
       'customer_location',case when profile in ('vendedor','conductor','facturacion') then v.customer_location end,
       'additional_locations',case when profile in ('vendedor','conductor','facturacion') then v.additional_locations else '{}' end));
 end if;
 -- The reference is fixed by provisioning, never supplied by the browser.
 case
    when op='eva_dispatch_candidates' and profile in ('admin','facturacion') then
      result:=eva_demo_reads.eva_dispatch_candidates(v.source_member,cid,(args->>'d')::date);
    when op='billing_route_folders' and profile in ('admin','facturacion') then
      select coalesce(jsonb_agg(to_jsonb(f)),'[]') into result from (
        select id,name,route_date,sheets,updated_at from public.billing_route_folders
        where company_id=cid and eva_demo_reads.eva_dispatch_scope(v.source_member,cid,sheets)
        order by updated_at desc limit 50
      ) f;
    when op='customer_terms' and profile in ('admin','cobranzas') then
      select coalesce(jsonb_agg(jsonb_build_object('internal_id',x.internal_id,'terms',x.fields->>'Terms')),'[]') into result from public.customers x where x.company_id=cid and x.internal_id in (select jsonb_array_elements_text(args->'ids') limit 150);
    when op='business_dashboard' and profile='admin' then
      result:=to_jsonb(eva_demo_reads.business_dashboard(v.source_member,cid));
    when op='company_customer_locations' and profile='admin' then
      select coalesce(jsonb_agg(to_jsonb(row_data)),'[]') into result from eva_demo_reads.company_customer_locations(v.source_member,cid) row_data;
    when op='company_sales_reps' and profile='admin' then
      select coalesce(jsonb_agg(to_jsonb(row_data)),'[]') into result from eva_demo_reads.company_sales_reps(v.source_member,cid) row_data;
    when op='customer_catalog_filter_options' and true then
      result:=to_jsonb(eva_demo_reads.customer_catalog_filter_options(v.source_member,cid,(args->>'shared_catalog')::boolean));
    when op='customer_dashboard_counts' and true then
      result:=to_jsonb(eva_demo_reads.customer_dashboard_counts(v.source_member,cid,(args->>'full_catalog')::boolean));
    when op='driver_route_dates' and profile='conductor' then
      select coalesce(jsonb_agg(to_jsonb(row_data)),'[]') into result from eva_demo_reads.driver_route_dates(v.source_member,cid,(args->>'first_day')::date,(args->>'last_day')::date) row_data;
    when op='driver_route_day' and profile='conductor' then
      select coalesce(jsonb_agg(to_jsonb(row_data)),'[]') into result from eva_demo_reads.driver_route_day(v.source_member,cid,(args->>'target_day')::date) row_data;
    when op='eva_admin_activity' and profile='admin' then
      result:=to_jsonb(eva_demo_reads.eva_admin_activity(v.source_member,cid));
    when op='eva_billing_driver_options' and profile in ('admin','facturacion') then
      select coalesce(jsonb_agg(to_jsonb(row_data)),'[]') into result from eva_demo_reads.eva_billing_driver_options(v.source_member,cid) row_data;
    when op='eva_client_list' and true then
      result:=to_jsonb(eva_demo_reads.eva_client_list(v.source_member,cid,args->'params'));
    when op='eva_customer_commercial_months' and true then
      select coalesce(jsonb_agg(to_jsonb(row_data)),'[]') into result from eva_demo_reads.eva_customer_commercial_months(v.source_member,cid,(args->>'k')::text,(args->>'first_day')::date,(args->>'last_day')::date) row_data;
    when op='eva_customer_document_history' and true then
      select coalesce(jsonb_agg(to_jsonb(row_data)),'[]') into result from eva_demo_reads.eva_customer_document_history(v.source_member,cid,(args->>'k')::text,(args->>'kind')::text,(args->>'first_day')::date,(args->>'last_day')::date,(args->>'page')::integer) row_data;
    when op='eva_customer_document_page' and true then
      select coalesce(jsonb_agg(to_jsonb(row_data)),'[]') into result from eva_demo_reads.eva_customer_document_page(v.source_member,cid,(args->>'k')::text,(args->>'kind')::text,(args->>'first_day')::date,(args->>'last_day')::date,(args->>'page')::integer,(args->>'filter')::text) row_data;
    when op='eva_customer_payments' and true then
      select coalesce(jsonb_agg(to_jsonb(row_data)),'[]') into result from eva_demo_reads.eva_customer_payments(v.source_member,cid,(args->>'k')::text,(args->>'page')::integer) row_data;
    when op='eva_delivery_detail' and profile='conductor' then
      select coalesce(jsonb_agg(to_jsonb(row_data)),'[]') into result from eva_demo_reads.eva_delivery_detail(v.source_member,cid,(args->>'target_day')::date,(args->>'target_sheet')::text) row_data;
    when op='eva_driver_activity' and profile='conductor' then
      select coalesce(jsonb_agg(to_jsonb(row_data)),'[]') into result from eva_demo_reads.eva_driver_activity(v.source_member,cid,(args->>'d')::date) row_data;
    when op='eva_driver_inbox' and profile='conductor' then
      result:=to_jsonb(eva_demo_reads.eva_driver_inbox(v.source_member,cid,(args->>'page_number')::integer));
    when op='eva_logistics_catalog' and profile in ('admin','facturacion') then
      select coalesce(jsonb_agg(to_jsonb(row_data)),'[]') into result from eva_demo_reads.eva_logistics_catalog(v.source_member,cid) row_data;
    when op='eva_logistics_picker' and profile in ('admin','facturacion') then
      select coalesce(jsonb_agg(to_jsonb(row_data)),'[]') into result from eva_demo_reads.eva_logistics_picker(v.source_member,cid) row_data;
    when op='eva_logistics_routes' and profile='admin' then
      select coalesce(jsonb_agg(to_jsonb(row_data)),'[]') into result from eva_demo_reads.eva_logistics_routes(v.source_member,cid,(args->>'d')::date) row_data;
    when op='eva_ops_search' and true then
      select coalesce(jsonb_agg(to_jsonb(row_data)),'[]') into result from eva_demo_reads.eva_ops_search(v.source_member,cid,(args->>'exact_reference')::text,(args->>'lookup_context')::text,(args->>'page')::integer,(args->>'category')::text) row_data;
    when op='eva_receivables_slice' and profile in ('admin','cobranzas') then
      result:=to_jsonb(eva_demo_reads.eva_receivables_slice(v.source_member,cid,(args->>'after_key')::text,(args->>'overview')::boolean));
    when op='eva_route_collections' and profile='conductor' then
      result:=to_jsonb(eva_demo_reads.eva_route_collections(v.source_member,cid,(args->>'d')::date,(args->>'s')::text));
    when op='eva_sales_live_status' and profile in ('ventas','admin','vendedor') then
      result:=to_jsonb(eva_demo_reads.eva_sales_live_status(v.source_member,cid));
    when op='eva_sales_page' and profile in ('ventas','admin','vendedor') then
      result:=to_jsonb(eva_demo_reads.eva_sales_page(v.source_member,cid,(args->>'first_day')::date,(args->>'last_day')::date,args->'filters',(args->>'sort_by')::text,(args->>'page_number')::integer));
    when op='eva_sales_summary' and profile in ('ventas','admin','vendedor') then
      result:=to_jsonb(eva_demo_reads.eva_sales_summary(v.source_member,cid,(args->>'first_day')::date,(args->>'last_day')::date,(args->>'portfolio_from')::date,(args->>'portfolio_to')::date,args->'filters'));
    when op='eva_sales_trend' and profile in ('ventas','admin','vendedor') then
      select coalesce(jsonb_agg(to_jsonb(row_data)),'[]') into result from eva_demo_reads.eva_sales_trend(v.source_member,cid,(args->>'first_day')::date,(args->>'last_day')::date,args->'filters',(args->>'daily')::boolean) row_data;
    when op='eva_seller_customer_metrics' and profile='vendedor' then
      select coalesce(jsonb_agg(to_jsonb(row_data)),'[]') into result from eva_demo_reads.eva_seller_customer_metrics(v.source_member,cid,array(select jsonb_array_elements_text(args->'customers'))) row_data;
    when op='eva_seller_sales_health' and profile in ('vendedor','ventas','admin') then
      result:=to_jsonb(eva_demo_reads.eva_seller_sales_health(v.source_member,cid));
    when op='filtered_customer_catalog' and profile='vendedor' then
      select coalesce(jsonb_agg(to_jsonb(row_data)),'[]') into result from eva_demo_reads.filtered_customer_catalog(v.source_member,cid,(args->>'query_text')::text,(args->>'page_number')::integer,(args->>'shared_catalog')::boolean,(args->>'filter_location')::text,(args->>'filter_route')::text,(args->>'filter_seller')::text,(args->>'filter_terms')::text) row_data;
    when op='load_customer_financial_summary' and true then
      select coalesce(jsonb_agg(to_jsonb(row_data)),'[]') into result from eva_demo_reads.load_customer_financial_summary(v.source_member,cid,(args->>'target_customer')::text) row_data;
    when op='read_eva_billing_documents' and profile in ('admin','facturacion') then
      select coalesce(jsonb_agg(to_jsonb(row_data)),'[]') into result from eva_demo_reads.read_eva_billing_documents(v.source_member,cid,(args->>'first_day')::date,(args->>'last_day')::date) row_data;
    when op='search_customers' and profile<>'vendedor' then
      select coalesce(jsonb_agg(to_jsonb(row_data)),'[]') into result from eva_demo_reads.search_customers(v.source_member,cid,(args->>'query_text')::text,(args->>'page_number')::integer) row_data;
    when op='eva_driver_stop_card' and profile='conductor' then
      result:=to_jsonb(eva_demo_reads.eva_driver_stop_card(v.source_member,cid,(args->>'d')::date,(args->>'s')::text,(args->>'r')::text));
    when op='eva_delivery_edit_state' and profile='conductor' then
      result:=to_jsonb(eva_demo_reads.eva_delivery_edit_state(v.source_member,cid,(args->>'d')::date,(args->>'s')::text,(args->>'r')::text));
    when op='eva_route_driver_metadata' and profile='conductor' then
      result:=to_jsonb(eva_demo_reads.eva_route_driver_metadata(v.source_member,cid,(args->>'d')::date,(args->>'s')::text,(args->>'r')::text));
    when op='load_driver_stop_finances' and profile='conductor' then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.load_driver_stop_finances(v.source_member,cid,(args->>'target_customer')::text,(args->>'target_day')::date,(args->>'target_sheet')::text,(args->>'target_row')::text) x;
    when op='can_read_customer_finances' and true then
      result:=to_jsonb(eva_demo_reads.can_read_customer_finances(v.source_member,cid,(args->>'target_customer')::text));
    when op='ev_customer_reconciliation' and true then
      result:=to_jsonb(eva_demo_reads.ev_customer_reconciliation(v.source_member,cid,(args->>'target_customer')::text));
    when op='eva_customer_open_credit_status' and true then
      result:=to_jsonb(eva_demo_reads.eva_customer_open_credit_status(v.source_member,cid,(args->>'k')::text));
    when op='eva_customer_product_history' and true then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.eva_customer_product_history(v.source_member,cid,(args->>'k')::text,(args->>'term')::text,(args->>'first_day')::date,(args->>'last_day')::date,(args->>'page')::integer) x;
    when op='eva_sales_products' and profile in ('admin','ventas','vendedor') then
      result:=to_jsonb(eva_demo_reads.eva_sales_products(v.source_member,cid,(args->>'first_day')::date,(args->>'last_day')::date,args->'filters'));
    else raise insufficient_privilege;
 end case;
 return result;
end $$;
revoke all on function public.eva_demo_read(text,text,jsonb) from public,authenticated;
grant execute on function public.eva_demo_read(text,text,jsonb) to anon;
notify pgrst,'reload schema';
commit;