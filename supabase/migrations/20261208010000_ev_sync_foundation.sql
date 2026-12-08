begin;
create schema eva_sync;
revoke all on schema eva_sync from public, anon, authenticated;
create table eva_sync.sync_sources (
 source text primary key, search_id integer unique not null,
 target_table text unique not null, key_fields text[] not null,
 expected_headers text[] not null, snapshot boolean not null,
 interval_minutes integer not null check(interval_minutes > 0)
);

insert into eva_sync.sync_sources values ('customers',2871,'customers',array['internal_id'],array['internal_id','name','company_name','phone','email','sales_rep','sales_rep_id','terms','territory','customer_location','billing_address','city','state','zip_code','balance','overdue_balance','credit_limit','created_at','last_modified_at','is_inactive','status'],true,30);
insert into eva_sync.sync_sources values ('invoices',2872,'invoices',array['internal_id'],array['internal_id','document_number','transaction_date','created_at','last_modified_at','due_date','customer_name','customer_id','sales_rep','sales_rep_id','status','terms','location','location_id','amount','amount_paid','amount_remaining','currency','memo','posting_period','created_from','territory','customer_location'],false,5);
insert into eva_sync.sync_sources values ('creditMemos',2873,'credit_memos',array['internal_id'],array['internal_id','document_number','transaction_date','created_at','last_modified_at','customer_name','customer_id','amount','status','location','location_id','account','account_id','currency','posting_period','sales_rep','sales_rep_id','territory','customer_location','amount_remaining','amount_paid','credit_memo_source','po_check'],false,5);
insert into eva_sync.sync_sources values ('payments',2874,'payments',array['internal_id'],array['internal_id','document_number','transaction_date','created_at','last_modified_at','customer_name','customer_id','amount','status','location','location_id','account','account_id','currency','posting_period','sales_rep','sales_rep_id','territory','customer_location','po_check','payment_method','payment_method_id'],false,5);
insert into eva_sync.sync_sources values ('salesDetails',2875,'sales_details',array['internal_id','line_unique_key'],array['internal_id','document_number','transaction_date','created_at','last_modified_at','customer_name','customer_id','sales_rep','sales_rep_id','status','terms','location','location_id','amount','currency','posting_period','created_from','territory','customer_location','line_unique_key','quantity','transaction_quantity','po_check','estimated_cost','estimated_gross_profit','gross_profit_margin','estimated_unit_cost','cost_estimate_type','price_level','item_name','item_id','units','transaction_type','unit_price'],false,5);
insert into eva_sync.sync_sources values ('items',2876,'items',array['item_id'],array['item_id','item_name','display_name','description','purchase_description','item_type','upc_code','is_inactive','created_at','last_modified_at','department','class','units_type','stock_unit','sale_unit','purchase_unit','base_price','average_cost','last_purchase_price','costing_method','manufacturer','manufacturer_country','weight','weight_unit','preferred_vendor','case_units','pallet_quantity','unit_size','category','ois_sales_unit','ois_purchase_unit','shelf_life_days','minimum_price','suggested_retail_price','warning_price','item_family','item_group','item_image','is_approved','purchase_price','promo_price_active'],true,30);
insert into eva_sync.sync_sources values ('inventory',2877,'inventory',array['item_id','location_id'],array['item_id','item_name','display_name','location_name','quantity_on_hand','quantity_available','quantity_committed','quantity_on_order','quantity_in_transit','quantity_external_in_transit','quantity_backordered','average_cost','inventory_value','reorder_point','preferred_stock_level','safety_stock_level','lead_time','inventory_classification','stock_unit','case_units','is_inactive','last_modified_at','last_quantity_change_at','location_id'],true,5);
insert into eva_sync.sync_sources values ('customerBalances',2879,'customer_balances',array['customer_id'],array['customer_id','customer_name','company_name','balance','overdue_balance','days_overdue','credit_limit','credit_hold','on_credit_hold','deposit_balance','unbilled_orders','terms','terms_days','sales_rep','territory','customer_location','payment_method','is_inactive','last_modified_at','receivables_account','customer_stage','sales_rep_id','current_balance','credit_headroom'],true,15);
insert into eva_sync.sync_sources values ('paymentApplications',2880,'payment_applications',array['payment_id','applied_transaction_id','line_unique_key','applied_link_type'],array['payment_id','payment_number','payment_date','created_at','customer_name','applied_transaction','applied_amount','applied_link_type','line_amount','payment_total','foreign_amount','payment_method','po_check','status','location','account','exchange_rate','line_unique_key','line_id','is_posting','transaction_type','customer_id','applied_transaction_id','applied_document_number','applied_transaction_type','applied_transaction_date','applied_due_date','payment_method_id','location_id','last_modified_at','sales_rep','sales_rep_id'],false,5);
insert into eva_sync.sync_sources values ('salesOrders',2881,'sales_orders',array['sales_order_id','line_unique_key'],array['sales_order_id','sales_order_number','order_date','created_at','customer_name','sales_rep','status','terms','location','territory','customer_location','customer_route','item_name','quantity_ordered','transaction_quantity','quantity_committed','quantity_fulfilled','quantity_billed','quantity_packed','quantity_picked','price_level','line_amount','order_total','amount_unbilled','estimated_cost','estimated_gross_profit','gross_profit_margin','estimated_unit_cost','cost_estimate_type','ship_date','actual_ship_date','closed_at','po_check','is_closed','line_unique_key','line_id','exchange_rate','approval_status','ship_complete','to_be_fulfilled','auto_closed_backorder','transaction_type','customer_id','sales_rep_id','location_id','item_id','unit_price','units','item_description','last_modified_at','currency'],false,5);
insert into eva_sync.sync_sources values ('fulfillments',2882,'item_fulfillments',array['fulfillment_id','line_unique_key'],array['fulfillment_id','fulfillment_number','fulfillment_date','created_at','created_from','customer_name','sales_rep','status','location','territory','customer_location','customer_route','warehouse','item_name','quantity_base','transaction_quantity','quantity_picked','quantity_packed','quantity_fulfilled','picked_at','packed_at','ship_date','actual_ship_date','shipping_carrier','ship_via','tracking_number','shipment_number','shipping_city','shipping_state','shipping_zip','shipping_cost','actual_shipping_cost','po_check','line_unique_key','line_id','transaction_type','is_posting','package_count','package_weight_lbs','to_location','originating_order_number','customer_id','sales_rep_id','location_id','item_id','units','item_description','last_modified_at','source_transaction_id','source_transaction_number','source_transaction_date','source_transaction_type'],false,5);
create table eva_sync.sync_jobs (
 company_id uuid not null references public.companies(id) on delete restrict,
 id uuid not null default gen_random_uuid(), source text not null references eva_sync.sync_sources(source),
 mode text not null check(mode in ('all','today','modified','historical')),
 date_from date, date_to date, created_at timestamptz not null default now(),
 status text not null default 'queued' check(status in ('queued','running','succeeded','failed','cancelled')),
 primary key(company_id,id), unique(company_id,id,source),
 check ((mode in ('all','today') and date_from is null and date_to is null) or
 (mode in ('modified','historical') and date_from is not null and date_to is not null and date_to-date_from between 0 and 30))
);
create table eva_sync.sync_runs (
 company_id uuid not null, id uuid not null default gen_random_uuid(), job_id uuid not null, source text not null,
 started_at timestamptz not null default now(), finished_at timestamptz,
 status text not null default 'running' check(status in ('running','validated','published','failed','cancelled')),
 expected_rows bigint check(expected_rows>=0), received_rows bigint check(received_rows>=0),
 bytes bigint check(bytes>=0), charset text, completeness_verified boolean not null default false,
 primary key(company_id,id), unique(company_id,id,source),
 foreign key(company_id,job_id,source) references eva_sync.sync_jobs(company_id,id,source),
 check(finished_at is null or finished_at>=started_at),
 check(status <> 'published' or (completeness_verified and expected_rows is not null and received_rows is not null and expected_rows=received_rows and finished_at is not null))
);
create unique index ev_one_active_run on eva_sync.sync_runs(company_id,source) where status in ('running','validated');
create table eva_sync.sync_batches (
 company_id uuid not null, run_id uuid not null, batch_no integer not null check(batch_no>=0),
 row_count integer not null check(row_count>=0), payload_sha256 text not null check(payload_sha256 ~ '^[0-9a-f]{64}$'),
 primary key(company_id,run_id,batch_no), foreign key(company_id,run_id) references eva_sync.sync_runs(company_id,id)
);
create table eva_sync.staging_rows (
 company_id uuid not null, run_id uuid not null, batch_no integer not null,
 row_key jsonb not null check(jsonb_typeof(row_key)='array'), payload jsonb not null check(jsonb_typeof(payload)='object'),
 primary key(company_id,run_id,row_key), foreign key(company_id,run_id,batch_no) references eva_sync.sync_batches(company_id,run_id,batch_no)
);
create table eva_sync.sync_checkpoints (
 company_id uuid not null, source text not null, run_id uuid not null, covered_through date not null,
 updated_at timestamptz not null default now(), primary key(company_id,source),
 foreign key(company_id,run_id,source) references eva_sync.sync_runs(company_id,id,source)
);
create table eva_sync.sync_errors (
 company_id uuid not null, run_id uuid not null, id bigint generated always as identity,
 error_code text not null, created_at timestamptz not null default now(),
 primary key(company_id,run_id,id), foreign key(company_id,run_id) references eva_sync.sync_runs(company_id,id)
);
create table eva_sync.sync_reconciliation (
 company_id uuid not null, run_id uuid not null, metric text not null,
 expected numeric, observed numeric, status text not null check(status in ('pending','matched','mismatch','not_applicable')),
 primary key(company_id,run_id,metric), foreign key(company_id,run_id) references eva_sync.sync_runs(company_id,id)
);

create table eva_sync.customers (
 company_id uuid not null, run_id uuid not null, source text generated always as ('customers'::text) stored,
 payload jsonb not null check(jsonb_typeof(payload)='object'),
  internal_id text generated always as (coalesce(btrim(payload->>'internal_id'),'')) stored check (internal_id <> ''),
 updated_at timestamptz not null default now(),
 primary key(company_id,internal_id),
 foreign key(company_id,run_id,source) references eva_sync.sync_runs(company_id,id,source)
);
create index ev_customers_sales_rep_id on eva_sync.customers(company_id,(payload->>'sales_rep_id'));
create index ev_customers_last_modified_at on eva_sync.customers(company_id,(payload->>'last_modified_at'));
create table eva_sync.invoices (
 company_id uuid not null, run_id uuid not null, source text generated always as ('invoices'::text) stored,
 payload jsonb not null check(jsonb_typeof(payload)='object'),
  internal_id text generated always as (coalesce(btrim(payload->>'internal_id'),'')) stored check (internal_id <> ''),
 updated_at timestamptz not null default now(),
 primary key(company_id,internal_id),
 foreign key(company_id,run_id,source) references eva_sync.sync_runs(company_id,id,source)
);
create index ev_invoices_customer_id on eva_sync.invoices(company_id,(payload->>'customer_id'));
create index ev_invoices_location_id on eva_sync.invoices(company_id,(payload->>'location_id'));
create index ev_invoices_sales_rep_id on eva_sync.invoices(company_id,(payload->>'sales_rep_id'));
create index ev_invoices_transaction_date on eva_sync.invoices(company_id,(payload->>'transaction_date'));
create index ev_invoices_last_modified_at on eva_sync.invoices(company_id,(payload->>'last_modified_at'));
create table eva_sync.credit_memos (
 company_id uuid not null, run_id uuid not null, source text generated always as ('creditMemos'::text) stored,
 payload jsonb not null check(jsonb_typeof(payload)='object'),
  internal_id text generated always as (coalesce(btrim(payload->>'internal_id'),'')) stored check (internal_id <> ''),
 updated_at timestamptz not null default now(),
 primary key(company_id,internal_id),
 foreign key(company_id,run_id,source) references eva_sync.sync_runs(company_id,id,source)
);
create index ev_credit_memos_customer_id on eva_sync.credit_memos(company_id,(payload->>'customer_id'));
create index ev_credit_memos_location_id on eva_sync.credit_memos(company_id,(payload->>'location_id'));
create index ev_credit_memos_sales_rep_id on eva_sync.credit_memos(company_id,(payload->>'sales_rep_id'));
create index ev_credit_memos_transaction_date on eva_sync.credit_memos(company_id,(payload->>'transaction_date'));
create index ev_credit_memos_last_modified_at on eva_sync.credit_memos(company_id,(payload->>'last_modified_at'));
create table eva_sync.payments (
 company_id uuid not null, run_id uuid not null, source text generated always as ('payments'::text) stored,
 payload jsonb not null check(jsonb_typeof(payload)='object'),
  internal_id text generated always as (coalesce(btrim(payload->>'internal_id'),'')) stored check (internal_id <> ''),
 updated_at timestamptz not null default now(),
 primary key(company_id,internal_id),
 foreign key(company_id,run_id,source) references eva_sync.sync_runs(company_id,id,source)
);
create index ev_payments_customer_id on eva_sync.payments(company_id,(payload->>'customer_id'));
create index ev_payments_location_id on eva_sync.payments(company_id,(payload->>'location_id'));
create index ev_payments_sales_rep_id on eva_sync.payments(company_id,(payload->>'sales_rep_id'));
create index ev_payments_transaction_date on eva_sync.payments(company_id,(payload->>'transaction_date'));
create index ev_payments_last_modified_at on eva_sync.payments(company_id,(payload->>'last_modified_at'));
create table eva_sync.sales_details (
 company_id uuid not null, run_id uuid not null, source text generated always as ('salesDetails'::text) stored,
 payload jsonb not null check(jsonb_typeof(payload)='object'),
  internal_id text generated always as (coalesce(btrim(payload->>'internal_id'),'')) stored check (internal_id <> ''),  line_unique_key text generated always as (coalesce(btrim(payload->>'line_unique_key'),'')) stored check (line_unique_key <> ''),
 updated_at timestamptz not null default now(),
 primary key(company_id,internal_id,line_unique_key),
 foreign key(company_id,run_id,source) references eva_sync.sync_runs(company_id,id,source)
);
create index ev_sales_details_customer_id on eva_sync.sales_details(company_id,(payload->>'customer_id'));
create index ev_sales_details_item_id on eva_sync.sales_details(company_id,(payload->>'item_id'));
create index ev_sales_details_location_id on eva_sync.sales_details(company_id,(payload->>'location_id'));
create index ev_sales_details_sales_rep_id on eva_sync.sales_details(company_id,(payload->>'sales_rep_id'));
create index ev_sales_details_transaction_date on eva_sync.sales_details(company_id,(payload->>'transaction_date'));
create index ev_sales_details_last_modified_at on eva_sync.sales_details(company_id,(payload->>'last_modified_at'));
create table eva_sync.items (
 company_id uuid not null, run_id uuid not null, source text generated always as ('items'::text) stored,
 payload jsonb not null check(jsonb_typeof(payload)='object'),
  item_id text generated always as (coalesce(btrim(payload->>'item_id'),'')) stored check (item_id <> ''),
 updated_at timestamptz not null default now(),
 primary key(company_id,item_id),
 foreign key(company_id,run_id,source) references eva_sync.sync_runs(company_id,id,source)
);
create index ev_items_last_modified_at on eva_sync.items(company_id,(payload->>'last_modified_at'));
create table eva_sync.inventory (
 company_id uuid not null, run_id uuid not null, source text generated always as ('inventory'::text) stored,
 payload jsonb not null check(jsonb_typeof(payload)='object'),
  item_id text generated always as (coalesce(btrim(payload->>'item_id'),'')) stored check (item_id <> ''),  location_id text generated always as (coalesce(btrim(payload->>'location_id'),'')) stored,
 updated_at timestamptz not null default now(),
 primary key(company_id,item_id,location_id),
 foreign key(company_id,run_id,source) references eva_sync.sync_runs(company_id,id,source)
);
create index ev_inventory_last_modified_at on eva_sync.inventory(company_id,(payload->>'last_modified_at'));
create table eva_sync.customer_balances (
 company_id uuid not null, run_id uuid not null, source text generated always as ('customerBalances'::text) stored,
 payload jsonb not null check(jsonb_typeof(payload)='object'),
  customer_id text generated always as (coalesce(btrim(payload->>'customer_id'),'')) stored check (customer_id <> ''),
 updated_at timestamptz not null default now(),
 primary key(company_id,customer_id),
 foreign key(company_id,run_id,source) references eva_sync.sync_runs(company_id,id,source)
);
create index ev_customer_balances_sales_rep_id on eva_sync.customer_balances(company_id,(payload->>'sales_rep_id'));
create index ev_customer_balances_last_modified_at on eva_sync.customer_balances(company_id,(payload->>'last_modified_at'));
create table eva_sync.payment_applications (
 company_id uuid not null, run_id uuid not null, source text generated always as ('paymentApplications'::text) stored,
 payload jsonb not null check(jsonb_typeof(payload)='object'),
  payment_id text generated always as (coalesce(btrim(payload->>'payment_id'),'')) stored check (payment_id <> ''),  applied_transaction_id text generated always as (coalesce(btrim(payload->>'applied_transaction_id'),'')) stored,  line_unique_key text generated always as (coalesce(btrim(payload->>'line_unique_key'),'')) stored check (line_unique_key <> ''),  applied_link_type text generated always as (coalesce(btrim(payload->>'applied_link_type'),'')) stored,
 updated_at timestamptz not null default now(),
 primary key(company_id,payment_id,applied_transaction_id,line_unique_key,applied_link_type),
 foreign key(company_id,run_id,source) references eva_sync.sync_runs(company_id,id,source)
);
create index ev_payment_applications_customer_id on eva_sync.payment_applications(company_id,(payload->>'customer_id'));
create index ev_payment_applications_location_id on eva_sync.payment_applications(company_id,(payload->>'location_id'));
create index ev_payment_applications_sales_rep_id on eva_sync.payment_applications(company_id,(payload->>'sales_rep_id'));
create index ev_payment_applications_payment_date on eva_sync.payment_applications(company_id,(payload->>'payment_date'));
create index ev_payment_applications_last_modified_at on eva_sync.payment_applications(company_id,(payload->>'last_modified_at'));
create table eva_sync.sales_orders (
 company_id uuid not null, run_id uuid not null, source text generated always as ('salesOrders'::text) stored,
 payload jsonb not null check(jsonb_typeof(payload)='object'),
  sales_order_id text generated always as (coalesce(btrim(payload->>'sales_order_id'),'')) stored check (sales_order_id <> ''),  line_unique_key text generated always as (coalesce(btrim(payload->>'line_unique_key'),'')) stored check (line_unique_key <> ''),
 updated_at timestamptz not null default now(),
 primary key(company_id,sales_order_id,line_unique_key),
 foreign key(company_id,run_id,source) references eva_sync.sync_runs(company_id,id,source)
);
create index ev_sales_orders_customer_id on eva_sync.sales_orders(company_id,(payload->>'customer_id'));
create index ev_sales_orders_item_id on eva_sync.sales_orders(company_id,(payload->>'item_id'));
create index ev_sales_orders_location_id on eva_sync.sales_orders(company_id,(payload->>'location_id'));
create index ev_sales_orders_sales_rep_id on eva_sync.sales_orders(company_id,(payload->>'sales_rep_id'));
create index ev_sales_orders_order_date on eva_sync.sales_orders(company_id,(payload->>'order_date'));
create index ev_sales_orders_last_modified_at on eva_sync.sales_orders(company_id,(payload->>'last_modified_at'));
create table eva_sync.item_fulfillments (
 company_id uuid not null, run_id uuid not null, source text generated always as ('fulfillments'::text) stored,
 payload jsonb not null check(jsonb_typeof(payload)='object'),
  fulfillment_id text generated always as (coalesce(btrim(payload->>'fulfillment_id'),'')) stored check (fulfillment_id <> ''),  line_unique_key text generated always as (coalesce(btrim(payload->>'line_unique_key'),'')) stored check (line_unique_key <> ''),
 updated_at timestamptz not null default now(),
 primary key(company_id,fulfillment_id,line_unique_key),
 foreign key(company_id,run_id,source) references eva_sync.sync_runs(company_id,id,source)
);
create index ev_item_fulfillments_customer_id on eva_sync.item_fulfillments(company_id,(payload->>'customer_id'));
create index ev_item_fulfillments_item_id on eva_sync.item_fulfillments(company_id,(payload->>'item_id'));
create index ev_item_fulfillments_location_id on eva_sync.item_fulfillments(company_id,(payload->>'location_id'));
create index ev_item_fulfillments_sales_rep_id on eva_sync.item_fulfillments(company_id,(payload->>'sales_rep_id'));
create index ev_item_fulfillments_fulfillment_date on eva_sync.item_fulfillments(company_id,(payload->>'fulfillment_date'));
create index ev_item_fulfillments_last_modified_at on eva_sync.item_fulfillments(company_id,(payload->>'last_modified_at'));
-- No client access or exposed RPC in this foundation. Future backend must authorize tenant and account before writing.
do $$ declare t record; begin
 for t in select tablename from pg_tables where schemaname='eva_sync' loop
  execute format('alter table eva_sync.%I enable row level security',t.tablename);
  execute format('revoke all on eva_sync.%I from public, anon, authenticated',t.tablename);
 end loop;
end $$;
commit;
