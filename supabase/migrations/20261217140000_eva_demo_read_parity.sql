begin;
-- Compile only reviewed projections. The pinned hashes also cover functions
-- declared volatile that only authorize access and select monitoring data.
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
'public.eva_dispatch_candidates',
'private.can_manage_credit_products',
'private.can_sync_eva_netsuite',
'private.eva_client_exact_rows',
'private.eva_driver_notice_allowed',
'private.can_read_shared_followup',
'private.eva_extra_receipt_customer',
'private.eva_extra_receipt_reviewer',
'private.eva_intelligence_customers',
'private.eva_invoice_document_filtered',
'private.eva_notification_visible',
'private.eva_route_review_rows',
'private.eva_route_comment_read',
'public.admin_driver_route_history',
'public.can_export_route_to_google',
'public.billing_route_customer_details',
'public.credit_customer_choices',
'public.credit_month_midway_reference',
'public.credit_month_report',
'public.credit_month_metadata_audit',
'public.credit_month_report',
'public.customer_notifications_inbox',
'public.ev_compact_monthly_volume',
'public.ev_stage_authorize',
'public.ev_financial_check_history',
'public.ev_monitor',
'public.eva_admin_capture_status',
'public.eva_admin_last_manual_sync',
'public.eva_admin_rep_details',
'public.eva_card_observation',
'public.eva_commercial_matrix_filtered',
'public.eva_commercial_read',
'public.eva_commercial_factors',
'public.eva_commercial_history',
'public.eva_commercial_rep_directory',
'public.eva_admin_rep_catalog',
'public.eva_company_document_profile',
'public.eva_credit_monthly_product_metadata',
'public.eva_customer_comment_history',
'public.eva_customer_invoice_evidence_page',
'public.eva_delivery_comment_keys',
'public.eva_delivery_receipt',
'public.eva_document_print_detail',
'public.eva_document_print_with_profile',
'public.eva_documentary_status',
'public.eva_driver_extra_invoices',
'public.eva_driver_link_directory',
'public.eva_extra_receipt_file',
'public.eva_extra_receipts_review_page',
'public.eva_financial_observations',
'public.eva_financial_revision',
'public.eva_find_documents',
'public.eva_history_page',
'public.eva_import_activity',
'public.eva_logistics_stop_activity',
'public.eva_logistics_stops',
'public.eva_logistics_receipt',
'public.eva_midway_status',
'public.eva_netsuite_manual_reports',
'public.eva_netsuite_manual_settings',
'public.eva_notification_metadata',
'public.eva_older_credits_to_verify',
'public.eva_presence_directory',
'public.eva_receivables_delivery_plan',
'public.eva_receivables_notices',
'public.eva_route_comment_file',
'public.eva_route_comment_list',
'public.eva_route_review_customer',
'public.eva_route_review_history',
'public.eva_route_review_page',
'public.eva_sales_csv_rows',
'public.eva_score_read',
'public.eva_score_v2_inbox',
'public.eva_seller_delivery_comment_index',
'public.eva_seller_delivery_progress',
'public.eva_sync_operations_status',
'public.eva_unassigned_route_sheet_page',
'public.find_followup_customers',
'public.followup_customer_contacts',
'public.followup_month_counts',
'public.followup_team',
'public.invoice_customer_assignments',
'public.read_eva_credit_product_sales',
'public.read_eva_transaction_archive',
'public.receivables_customer_assignments',
'public.resolve_sales_customer'];
 hashes text[]:=array['0517a74a66dd13505ad928dc5812877e',
'c96bf412e6e0f8588331302b2c4c3a76',
'9127e3550e92362dcd3eb17cffd231f2',
'8d895063852cadf68748f14f6782a35b',
'5113f18083dc5fcb2e364821f64883d7',
'20c592e3d6fe7dfeac6eda5971f5e3e8',
'2c26575e06b233a3992fd5a9d131bd32',
'6b54613b0df282c54bbc3ab66173b5be',
'a91573d02283b02185dc8b2a729a8e95',
'e6d44dee4741b635323569f95c77752e',
'b8d549b627cadb87c36f7fc695c4821e',
'69a08643872e08f68bb957f41a18ed30',
'c28728bd9f022c3822909c53dc9bd321',
'1d6fb7904113886ebfb2c9445c8e4858',
'b2248bee9991c6295891887a648113c8',
'f6234d411d6e0aedb7a05ceb24d9ba11',
'08d761bf193470d95ddb8c81317be632',
'581323e275b84658c7ef429c8a3b82b8',
'af55a9e478c781e48f60d4472d61da4a',
'a6f5c167ca14977043cb80865ef96c5a',
'87b14329d83a95bdfc1f811e75d93ffd',
'b72ae03bfa2be5f81e8ad5e3f7c9c74f',
'7a4bd92ef0884054b79e1b284112327d',
'99504196f10c1c5c5a2e7cbcc75fa807',
'4a4315cf89bc79f04d42f80e83206110',
'a9998bd359dd74fd21ab8a41a2f4efb3',
'edacbd3f8ca246df5c551015ace9d96f',
'fa0d7f74a9ed7edbad726bce5fea414a',
'6449af29193d270e356dbc72ab2260cf',
'f06c06c48ac69d8290d0c5f759744191',
'1613e4a4904689a7ff77b0e24b9eb1de',
'816b3ea4a9c550eb17c249adc79c65c4',
'e937029615cf8091ffff5c440a99959c',
'68ab7d190976cd594afddc1e26756c53',
'9d9245f1a6069fd1f236ff6ecf82141c',
'57c2e74f5523dd2726526eab59624816',
'db4ed2edccfe4a99b8758a9952b82aed',
'13b3c7bd757111ff4b1cf5a824eaed22',
'6b674c99e5ec22bae72b1a5268b481f7',
'e2a87444edc472a7c3ab8da8136e0804',
'68bed81f5177bff8762c9118858b17f9',
'382d9b7fc7e72e180a4eb3b4d469b94f',
'33a674a5a30021bc11a679a2b58a8263',
'd65ad5244f3fd335a5586ee11b0712c4',
'b7055d7c29e73038eab10e35da96f456',
'0fb1eb1d0391173a75fc303a35c875d7',
'bdbc786cab71421f860bab25198d04b6',
'69bb2a3cd6865ceccdc973ed51a1c621',
'26a4bd7d0e8de25a4ce1de5bc0cb2801',
'0cab07bd5857fdf5b48e8abc7aaef389',
'0c16fb26b46e5dbc9a8a26f13ae548cb',
'dd51c4b875fa0ddcc16d81dba3627f45',
'f1e614b8b7b596c52891bd6687b481e8',
'3f0595bec3f0be5f436b8b91428e76fa',
'844cc6d9395e4428d4eafc9435fed8e3',
'41a3b4384059e1717ebec37582881f37',
'2e0760db776aa982316208acc3b3ba69',
'f4799c41961b6b2929782fbf9b0ae59c',
'90e7594aec86f99aac6cb021ae53aa80',
'eb3e9a8febbddd8e7485c3cd4b98a060',
'0160005bf3e936fdcdeb381d1a4af1fd',
'95d5162f712b7ee985d42b830334bd9f',
'321cb4a61046d03740b8a7df031bc107',
'718d5054b92ecdcf6048328d073b9614',
'e136b260e346a85a27190060e1a10494',
'786504bd7537bc10b66b6dd0d7a41a27',
'6f9320b265bbc62c196354dd3f1b1d83',
'06d2eda02ea0267446b98dc1ed9a942d',
'ff955397c856c6ea4ddcd20dda966fb5',
'c8ff05a9a1c0a60a21ed7056e890abaf',
'81af3b152277e2df58ddb1c41a104624',
'f11def5d8aa85d96daa0d6a2fecab166',
'f89a51415c1b9966d20f0085a0365e35',
'1c16db8784df97e0c08738c9cb5b5d16',
'09d8d99d4add9f7c933253f030662e6e',
'f2e951a8d01da989b903f24d5cf70e06',
'278b8cd441c7bddfc36902c292ac0da5',
'9c55a10871dc94697a629b2702a430ad',
'684d2f83ee47221733c14ba5d5cba7c4',
'aff56382b3f46f3ac7164ea2ce342aa4',
'aa1ad6f1bfafb46d29c3611568a4ba2f',
'7518c9bb0c0b5a551dd7defb63e90593',
'c8cfb9be612b47ff6d2a392187998733',
'31b06d660b40c1c1111e7c7cd5230749',
'c6477b837e1df3f7b7063dcb52f84cea'];
 n text; def text; pos int; dep text;
begin
 for pos in 87..cardinality(names) loop
  n:=names[pos];
  select pg_get_functiondef(p.oid) into strict def from pg_proc p join pg_namespace s on s.oid=p.pronamespace
   where s.nspname||'.'||p.proname=n and p.prokind='f'
     and case when p.prokind='f' and s.nspname in ('public','private','eva_compact','eva_sync') then md5(pg_get_functiondef(p.oid))=hashes[pos-86] else false end;
  for j in reverse 16..1 loop
   def:=regexp_replace(def,'\$'||j||'\M','$'||(j+1),'g');
  end loop;
  def:=regexp_replace(def,'auth\.uid\(\)','demo_read_subject','gi');
  def:=replace(def,'FUNCTION '||n||'(', 'FUNCTION eva_demo_reads.'||split_part(n,'.',2)||'(demo_read_subject uuid, ');
  foreach dep in array names loop
   def:=regexp_replace(def,'\m'||replace(dep,'.','\.')||'\s*\(','eva_demo_reads.'||split_part(dep,'.',2)||'(demo_read_subject, ','gi');
  end loop;
  def:=replace(def,'demo_read_subject, )','demo_read_subject)');
  def:=replace(def,'demo_read_subject uuid, )','demo_read_subject uuid)');
  execute def;
 end loop;
end $compile$;
revoke all on all functions in schema eva_demo_reads from public,anon,authenticated,service_role;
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
    when op='customers' then
      select coalesce(jsonb_agg(jsonb_build_object('internal_id',x.internal_id,'fields',x.fields)),'[]') into result
      from public.customers x cross join eva_demo_reads.eva_client_scope(v.source_member,cid) scope
      where x.company_id=cid and x.internal_id in (select jsonb_array_elements_text(args->'ids') limit 150)
      and (not scope.portfolio or (x.sales_rep_key=scope.rep and x.location_key=any(scope.locations)));
    when op='customer_eva_details' then
      select coalesce(jsonb_agg(jsonb_build_object('discount_percent',x.discount_percent,'business_hours',x.business_hours,'delivery_hours',x.delivery_hours)),'[]') into result
      from public.customer_eva_details x join public.customers c on c.company_id=cid and c.internal_id=x.customer_id
      cross join eva_demo_reads.eva_client_scope(v.source_member,cid) scope
      where x.company_id=cid and x.customer_id=args->>'id'
      and (not scope.portfolio or (c.sales_rep_key=scope.rep and c.location_key=any(scope.locations)));
    when op='customer_followups' then
      select coalesce(jsonb_agg(to_jsonb(x)-'attachment_path'),'[]') into result from (
       select f.* from public.customer_followups f join public.customers c on c.company_id=cid and c.internal_id=f.internal_id
       cross join eva_demo_reads.eva_client_scope(v.source_member,cid) scope
       where f.company_id=cid and (not f.shared_notification or eva_demo_reads.can_read_shared_followup(v.source_member,f.id))
       and (not scope.portfolio or (c.sales_rep_key=scope.rep and c.location_key=any(scope.locations)))
       and (case when args->>'id' is not null then f.internal_id=args->>'id' else f.kind='activity' end)
       and (args->>'after' is null or f.due_at>=(args->>'after')::timestamptz)
       and (args->>'before' is null or f.due_at<(args->>'before')::timestamptz)
       and (not coalesce((args->>'pending')::boolean,false) or f.completed_at is null)
       and (not coalesce((args->>'mine')::boolean,false) or f.assignee_id=v.source_member)
       order by case when args->>'id' is null then f.due_at end,f.created_at desc,f.id limit 200 offset greatest(0,(args->>'offset')::int)
      ) x;
    when op='sales_route_visits' and profile in ('admin','ventas','vendedor') then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from (
        select r.* from public.sales_route_visits r cross join eva_demo_reads.eva_client_scope(v.source_member,cid) scope
        where r.company_id=cid and r.visit_date between (args->>'start')::date and (args->>'end')::date
        and eva_demo_reads.sales_visit_access(v.source_member,cid,r.seller,r.location,false)
        and (not scope.portfolio or exists(select from public.customers c where c.company_id=cid and c.internal_id=r.customer_id and c.sales_rep_key=scope.rep and c.location_key=any(scope.locations)))
        order by r.visit_date,r.id limit least(1000,(args->>'limit')::int) offset greatest(0,(args->>'offset')::int)
      ) x;
    when op='customer_imports' and profile='admin' then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from (select id,file_name,imported_at,created_count,updated_count,unchanged_count from public.customer_imports where company_id=cid order by imported_at desc limit 10) x;
    when op='company_location_settings' and profile='admin' then
      select coalesce(jsonb_agg(jsonb_build_object('location',location,'location_code',location_code,'address',address)),'[]') into result from public.company_location_settings where company_id=cid;
    when op='team' and profile='admin' then
      select jsonb_build_object(
       'company_members',(select coalesce(jsonb_agg(to_jsonb(x) order by email),'[]') from (select user_id,email,role_id,department_id,customer_location,sales_rep,active,operational_roles,additional_role_ids,additional_locations from public.company_members where company_id=cid) x),
       'company_roles',(select jsonb_agg(jsonb_build_object('id',id,'name',name,'access_level',access_level) order by name) from public.company_roles where company_id=cid),
       'departments',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name)),'[]') from public.departments where company_id=cid),
       'company_invitations',(select coalesce(jsonb_agg(to_jsonb(i)-'company_id'),'[]') from public.company_invitations i where company_id=cid),
       'driver_route_assignments',(select coalesce(jsonb_agg(jsonb_build_object('user_id',user_id,'route_label',route_label)),'[]') from public.driver_route_assignments where company_id=cid)
      ) into result;
    when op='driver_route_assignments' and profile='conductor' then
      select coalesce(jsonb_agg(jsonb_build_object('route_label',route_label)),'[]') into result from public.driver_route_assignments where company_id=cid and user_id=v.source_member;
    when op='certification_status' and profile='admin' and eva_demo_reads.eva_admin_can_view_sync(v.source_member,cid) then
      select jsonb_build_object('last',(select to_jsonb(x) from (
        select started_at,finished_at,documents,reasons,certified_at,
         case when certified_at is not null then 'certified'
          when finished_at is not null and reasons=array['independent_attestation_pending'] then 'reconciled'
          else 'provisional' end reliability from private.eva_open_cert_attempts where company_id=cid order by started_at desc limit 1) x),
        'next',(select case when forced then now() else last_attempt+interval '60 minutes' end from private.eva_open_cert_schedule where company_id=cid),
        'last_certified',(select max(certified_at) from private.eva_open_cert_attempts where company_id=cid),
        'evaluable',(select count(*) from private.eva_score_current where company_id=cid and metrics->>'score' is not null)) into result;
    when op='guest_directory' and profile='admin' then
      select coalesce(jsonb_agg(jsonb_build_object('id',id,'email',email,'role',role_name,'active',enabled,
       'created',created_at,'last',last_seen,'expires',expires_at,'revoked',revoked_at)),'[]') into result
       from private.eva_demo_guest where company_id=cid;
    when op='unread' and profile in ('vendedor','conductor','facturacion','cobranzas') then
      select to_jsonb(count(*)) into result from public.customer_notifications n where n.company_id=cid
      and n.recipient_id=v.source_member and completed_at is null and read_at is null
      and eva_demo_reads.eva_notification_visible(v.source_member,cid,n.followup_id);
    when op='credit_products' and profile='admin' and eva_demo_reads.can_manage_credit_products(v.source_member,cid) then
      with matches as materialized (
       select id,code,display_name,sale_unit,base_price,product_type,last_modified,upc_code from public.credit_products
       where company_id=cid and (args->>'code' is null or code=args->>'code')
       and (not (args?'codes') or code in (select jsonb_array_elements_text(args->'codes')))
       and (not (args?'upcs') or upc_code in (select jsonb_array_elements_text(args->'upcs')))
       and (coalesce(args->>'q','')='' or concat_ws(' ',code,display_name,upc_code) ilike '%'||(args->>'q')||'%')
      ) select jsonb_build_object('count',(select count(*) from matches),'rows',coalesce((select jsonb_agg(to_jsonb(x)) from
       (select * from matches order by code,id limit least(1000,(args->>'limit')::int) offset greatest(0,(args->>'offset')::int))x),'[]')) into result;
    when op='credit_midway_products' and profile='admin' and eva_demo_reads.can_manage_credit_products(v.source_member,cid) then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from (
       select code,upc,description,price,category,fixed_report_price from public.credit_midway_products where company_id=cid
        and (args->>'code' is null or code=args->>'code') and (not (args?'upcs') or upc in (select jsonb_array_elements_text(args->'upcs')))
        order by upc limit least(1000,(args->>'limit')::int) offset greatest(0,(args->>'offset')::int)
      ) x;
    when op='eva_linked_credits' and profile='admin' then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from (
       select id,credit_date,po,customer_name,updated_at,workflow_status,netsuite_document_number,cm_id,match_state,details
       from public.eva_linked_credits where company_id=cid and user_id=v.id and (args->>'id' is null or id::text=args->>'id')
       order by updated_at desc limit 100 offset greatest(0,(args->>'offset')::int)
      ) x;
    when op='admin_driver_route_history' and profile in ('admin','facturacion') then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.admin_driver_route_history(v.source_member,cid,(args->>'first_day')::date,(args->>'last_day')::date,(args->>'driver_filter')::text,(args->>'page_number')::integer) x;
    when op='billing_route_customer_details' and profile in ('admin','facturacion') then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.billing_route_customer_details(v.source_member,cid,array(select jsonb_array_elements_text(args->'customer_names'))::text[]) x;
    when op='credit_customer_choices' and profile='admin' then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.credit_customer_choices(v.source_member,cid,(args->>'term')::text) x;
    when op='credit_month_metadata_audit' and profile='admin' then
      result:=to_jsonb(eva_demo_reads.credit_month_metadata_audit(v.source_member,cid,(args->>'target_month')::date,(args->>'target_location')::text));
    when op='credit_month_midway_reference' and profile='admin' then
      result:=to_jsonb(eva_demo_reads.credit_month_midway_reference(v.source_member,cid,(args->>'target_month')::date,(args->>'target_location')::text));
    when op='credit_month_report' and profile='admin' then
      result:=to_jsonb(eva_demo_reads.credit_month_report(v.source_member,cid,(args->>'target_month')::date,(args->>'target_location')::text));
    when op='customer_notifications_inbox' and profile in ('facturacion','conductor','vendedor','cobranzas') then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.customer_notifications_inbox(v.source_member,cid,(args->>'show_completed')::boolean) x;
    when op='ev_compact_monthly_volume' and profile='admin' then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.ev_compact_monthly_volume(v.source_member,cid,(args->>'target_year')::integer) x;
    when op='ev_financial_check_history' and profile='admin' then
      result:=to_jsonb(eva_demo_reads.ev_financial_check_history(v.source_member,cid));
    when op='ev_monitor' and profile='admin' then
      result:=to_jsonb(eva_demo_reads.ev_monitor(v.source_member,cid));
    when op='eva_admin_can_view_sync' and profile='admin' then
      result:=to_jsonb(eva_demo_reads.eva_admin_can_view_sync(v.source_member,cid));
    when op='eva_admin_capture_status' and profile='admin' then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.eva_admin_capture_status(v.source_member,cid) x;
    when op='eva_admin_last_manual_sync' and profile='admin' then
      result:=to_jsonb(eva_demo_reads.eva_admin_last_manual_sync(v.source_member,cid));
    when op='eva_admin_rep_catalog' and profile='admin' then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.eva_admin_rep_catalog(v.source_member,cid) x;
    when op='eva_admin_rep_details' and profile='admin' then
      result:=to_jsonb(eva_demo_reads.eva_admin_rep_details(v.source_member,cid,(args->>'rep')::text,(args->>'section')::text,case when args?'page' then (args->>'page')::integer else 0 end));
    when op='eva_card_observation' and true then
      result:=to_jsonb(eva_demo_reads.eva_card_observation(v.source_member,cid,(args->>'k')::text));
    when op='eva_commercial_factors' and true then
      result:=to_jsonb(eva_demo_reads.eva_commercial_factors(v.source_member,cid,(args->>'customer')::text,(args->>'evaluated')::timestamp with time zone,(args->>'version')::integer));
    when op='eva_commercial_history' and true then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.eva_commercial_history(v.source_member,cid,(args->>'customer')::text) x;
    when op='eva_commercial_matrix_filtered' and profile in ('admin','ventas') then
      result:=to_jsonb(eva_demo_reads.eva_commercial_matrix_filtered(v.source_member,cid,(args->>'state')::text,(args->>'search')::text,(args->>'page')::integer,(args->>'risk_filter')::text,args->'opts'));
    when op='eva_commercial_read' and true then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.eva_commercial_read(v.source_member,cid,array(select jsonb_array_elements_text(args->'customers'))::text[]) x;
    when op='eva_company_document_profile' and true then
      result:=to_jsonb(eva_demo_reads.eva_company_document_profile(v.source_member,cid));
    when op='eva_credit_monthly_product_metadata' and profile='admin' then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.eva_credit_monthly_product_metadata(v.source_member,cid,(args->>'target_month')::date,args->'products',case when args?'excluded_draft' then (args->>'excluded_draft')::uuid else NULL::uuid end) x;
    when op='eva_customer_comment_history' and true then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.eva_customer_comment_history(v.source_member,cid,(args->>'k')::text) x;
    when op='eva_delivery_comment_keys' and profile='conductor' then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.eva_delivery_comment_keys(v.source_member,cid,(args->>'d')::date,(args->>'s')::text) x;
    when op='eva_delivery_receipt' and profile='conductor' then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.eva_delivery_receipt(v.source_member,cid,(args->>'target_day')::date,(args->>'target_sheet')::text,(args->>'target_row')::text) x;
    when op='eva_document_print_detail' and true then
      result:=to_jsonb(eva_demo_reads.eva_document_print_detail(v.source_member,cid,(args->>'reference')::text,(args->>'context')::text,(args->>'document_id')::text,(args->>'kind')::text));
    when op='eva_document_print_with_profile' and true then
      result:=to_jsonb(eva_demo_reads.eva_document_print_with_profile(v.source_member,cid,(args->>'reference')::text,(args->>'context')::text,(args->>'document_id')::text,(args->>'kind')::text));
    when op='eva_documentary_status' and profile='admin' then
      result:=to_jsonb(eva_demo_reads.eva_documentary_status(v.source_member,cid));
    when op='eva_driver_extra_invoices' and profile='conductor' then
      result:=to_jsonb(eva_demo_reads.eva_driver_extra_invoices(v.source_member,cid,(args->>'d')::date,(args->>'s')::text,(args->>'r')::text));
    when op='eva_driver_link_directory' and profile in ('admin','facturacion') then
      result:=to_jsonb(eva_demo_reads.eva_driver_link_directory(v.source_member,cid));
    when op='eva_extra_receipt_file' and profile in ('admin','cobranzas') then
      result:=to_jsonb(eva_demo_reads.eva_extra_receipt_file(v.source_member,cid,(args->>'receipt')::uuid));
    when op='eva_extra_receipts_review_page' and profile in ('admin','cobranzas') then
      result:=to_jsonb(eva_demo_reads.eva_extra_receipts_review_page(v.source_member,cid,(args->>'d')::date));
    when op='eva_financial_observations' and true then
      result:=to_jsonb(eva_demo_reads.eva_financial_observations(v.source_member,cid,array(select jsonb_array_elements_text(args->'customers'))::text[]));
    when op='eva_financial_revision' and true then
      result:=to_jsonb(eva_demo_reads.eva_financial_revision(v.source_member,cid));
    when op='eva_find_documents' and true then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.eva_find_documents(v.source_member,cid,(args->>'exact_reference')::text,(args->>'lookup_context')::text) x;
    when op='eva_history_page' and true then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.eva_history_page(v.source_member,cid,(args->>'k')::text,(args->>'kind')::text,(args->>'first_day')::date,(args->>'last_day')::date,(args->>'page')::integer,(args->>'filter')::text,args->'opts') x;
    when op='eva_import_activity' and profile='admin' then
      result:=to_jsonb(eva_demo_reads.eva_import_activity(v.source_member,cid));
    when op='eva_logistics_receipt' and profile in ('admin','facturacion') then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.eva_logistics_receipt(v.source_member,cid,(args->>'d')::date,(args->>'s')::text,(args->>'row_id')::text) x;
    when op='eva_logistics_stop_activity' and profile in ('admin','facturacion') then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.eva_logistics_stop_activity(v.source_member,cid,(args->>'d')::date,(args->>'s')::text) x;
    when op='eva_logistics_stops' and profile in ('admin','facturacion') then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.eva_logistics_stops(v.source_member,cid,(args->>'d')::date,(args->>'s')::text) x;
    when op='eva_midway_status' and profile='admin' then
      result:=to_jsonb(eva_demo_reads.eva_midway_status(v.source_member,cid,(args->>'period_start')::date,(args->>'site')::text));
    when op='eva_netsuite_manual_reports' and profile='admin' then
      result:=to_jsonb(eva_demo_reads.eva_netsuite_manual_reports(v.source_member,cid));
    when op='eva_netsuite_manual_settings' and profile='admin' then
      result:=to_jsonb(eva_demo_reads.eva_netsuite_manual_settings(v.source_member,cid));
    when op='eva_notification_metadata' and profile in ('facturacion','conductor','vendedor','cobranzas') then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.eva_notification_metadata(v.source_member,cid,array(select jsonb_array_elements_text(args->'ids'))::uuid[]) x;
    when op='eva_older_credits_to_verify' and profile='admin' then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.eva_older_credits_to_verify(v.source_member,cid,(args->>'before_day')::date) x;
    when op='eva_presence_directory' and profile='admin' then
      result:=to_jsonb(eva_demo_reads.eva_presence_directory(v.source_member,cid));
    when op='eva_receivables_delivery_plan' and profile in ('admin','cobranzas') then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.eva_receivables_delivery_plan(v.source_member,cid,(args->>'d')::date) x;
    when op='eva_receivables_notices' and profile in ('admin','cobranzas') then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.eva_receivables_notices(v.source_member,cid,(args->>'completed')::boolean) x;
    when op='eva_route_comment_file' and profile in ('facturacion','conductor','vendedor','cobranzas') then
      result:=to_jsonb(eva_demo_reads.eva_route_comment_file(v.source_member,cid,(args->>'comment')::uuid,(args->>'part')::integer));
    when op='eva_route_comment_list' and profile in ('facturacion','conductor','vendedor','cobranzas') then
      result:=to_jsonb(eva_demo_reads.eva_route_comment_list(v.source_member,cid,(args->>'d')::date,(args->>'s')::text,(args->>'r')::text));
    when op='eva_route_review_customer' and profile in ('admin','cobranzas') then
      result:=to_jsonb(eva_demo_reads.eva_route_review_customer(v.source_member,cid,(args->>'d')::date,(args->>'s')::text,array(select jsonb_array_elements_text(args->'documents'))::text[]));
    when op='eva_route_review_history' and profile in ('admin','cobranzas') then
      result:=to_jsonb(eva_demo_reads.eva_route_review_history(v.source_member,cid,(args->>'d')::date,(args->>'s')::text,(args->>'r')::text));
    when op='eva_route_review_page' and profile in ('admin','cobranzas') then
      result:=to_jsonb(eva_demo_reads.eva_route_review_page(v.source_member,cid,(args->>'first_day')::date,(args->>'last_day')::date,args->'filters',(args->>'page')::integer));
    when op='eva_sales_csv_rows' and profile in ('admin','vendedor','ventas') then
      result:=to_jsonb(eva_demo_reads.eva_sales_csv_rows(v.source_member,cid,(args->>'first_day')::date,(args->>'last_day')::date,args->'filters'));
    when op='eva_score_read' and true then
      result:=to_jsonb(eva_demo_reads.eva_score_read(v.source_member,cid,case when args?'customer' then (args->>'customer')::text else NULL::text end,case when args?'state' then (args->>'state')::text else 'active'::text end,case when args?'page' then (args->>'page')::integer else 0 end,case when args?'search' then (args->>'search')::text else ''::text end));
    when op='eva_score_v2_inbox' and profile in ('admin','ventas') then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.eva_score_v2_inbox(v.source_member,cid) x;
    when op='eva_seller_delivery_comment_index' and profile='vendedor' then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.eva_seller_delivery_comment_index(v.source_member,cid,(args->>'d')::date) x;
    when op='eva_seller_delivery_progress' and profile='vendedor' then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.eva_seller_delivery_progress(v.source_member,cid,(args->>'d')::date) x;
    when op='eva_sync_operations_status' and profile='admin' then
      result:=to_jsonb(eva_demo_reads.eva_sync_operations_status(v.source_member,cid));
    when op='eva_unassigned_route_sheet_page' and profile in ('admin','facturacion') then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.eva_unassigned_route_sheet_page(v.source_member,cid,(args->>'first_day')::date,(args->>'last_day')::date,(args->>'page')::integer) x;
    when op='find_followup_customers' and true then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.find_followup_customers(v.source_member,cid,(args->>'customer_name')::text) x;
    when op='followup_customer_contacts' and true then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.followup_customer_contacts(v.source_member,cid,array(select jsonb_array_elements_text(args->'customer_ids'))::text[]) x;
    when op='followup_month_counts' and true then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.followup_month_counts(v.source_member,cid,(args->>'range_start')::timestamp with time zone,(args->>'range_end')::timestamp with time zone,(args->>'browser_timezone')::text,(args->>'only_mine')::boolean) x;
    when op='followup_team' and true then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.followup_team(v.source_member,cid) x;
    when op='invoice_customer_assignments' and profile in ('admin','facturacion') then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.invoice_customer_assignments(v.source_member,cid,array(select jsonb_array_elements_text(args->'customer_names'))::text[]) x;
    when op='read_eva_credit_product_sales' and profile='admin' then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.read_eva_credit_product_sales(v.source_member,cid,(args->>'product_code')::text,array(select jsonb_array_elements_text(args->'customer_ids'))::text[],(args->>'page_offset')::integer) x;
    when op='read_eva_transaction_archive' and profile='admin' then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.read_eva_transaction_archive(v.source_member,cid,(args->>'document_kind')::text,case when args?'search_term' then (args->>'search_term')::text else NULL::text end) x;
    when op='receivables_customer_assignments' and profile in ('admin','cobranzas') then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.receivables_customer_assignments(v.source_member,cid,array(select jsonb_array_elements_text(args->'customer_names'))::text[]) x;
    when op='resolve_sales_customer' and true then
      select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from eva_demo_reads.resolve_sales_customer(v.source_member,cid,(args->>'customer_name')::text) x;
    else raise insufficient_privilege;
 end case;
 return result;
end $$;
revoke all on function public.eva_demo_read(text,text,jsonb) from public,authenticated;
grant execute on function public.eva_demo_read(text,text,jsonb) to anon;
notify pgrst,'reload schema';
commit;