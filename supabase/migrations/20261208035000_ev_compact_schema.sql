BEGIN;
SET LOCAL lock_timeout='5s';
CREATE SCHEMA eva_compact;
REVOKE ALL ON SCHEMA eva_compact FROM PUBLIC, anon, authenticated;
CREATE TABLE eva_compact.dictionary (
 company_id uuid NOT NULL REFERENCES public.companies(id),
 id integer GENERATED ALWAYS AS IDENTITY,
 field text NOT NULL, value text NOT NULL,
 PRIMARY KEY(company_id,id), UNIQUE(company_id,field,value)
);
CREATE TABLE eva_compact.source_layout (
 source text PRIMARY KEY REFERENCES eva_sync.sync_sources(source),
 header_fields text[] NOT NULL, line_fields text[] NOT NULL,
 expected_headers text[] NOT NULL
);
CREATE TABLE eva_compact.import_blocks (
 company_id uuid NOT NULL REFERENCES public.companies(id),
 source text NOT NULL REFERENCES eva_sync.sync_sources(source),
 date_from date NOT NULL, date_to date NOT NULL,
 manifest_sha256 text NOT NULL CHECK(manifest_sha256 ~ '^[0-9a-f]{64}$'),
 row_count bigint NOT NULL CHECK(row_count>=0),
 committed_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(company_id,source,date_from,date_to),
 CHECK(date_to-date_from BETWEEN 0 AND 30)
);
-- This ledger is reserved for the future transactional loader; no checkpoints are advanced here.
CREATE FUNCTION eva_compact.capacity() RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
 SELECT jsonb_build_object('database_bytes',b,'assumed_limit_bytes',8589934592::bigint,
 'used_percent',round(b::numeric*100/8589934592,2),
 'state',CASE WHEN b>=8589934592::numeric*0.85 THEN 'stop' WHEN b>=8589934592::numeric*0.75 THEN 'warning' ELSE 'ok' END)
 FROM (SELECT pg_database_size(current_database()) b) q
$$;
REVOKE ALL ON FUNCTION eva_compact.capacity() FROM PUBLIC, anon, authenticated;

DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM eva_sync.sync_sources WHERE source='salesDetails' AND expected_headers=ARRAY['internal_id','document_number','transaction_date','created_at','last_modified_at','customer_name','customer_id','sales_rep','sales_rep_id','status','terms','location','location_id','amount','currency','posting_period','created_from','territory','customer_location','line_unique_key','quantity','transaction_quantity','po_check','estimated_cost','estimated_gross_profit','gross_profit_margin','estimated_unit_cost','cost_estimate_type','price_level','item_name','item_id','units','transaction_type','unit_price']::text[]) THEN RAISE EXCEPTION 'Source layout mismatch: salesDetails'; END IF;
END $$;
INSERT INTO eva_compact.source_layout VALUES ('salesDetails',ARRAY['document_number','transaction_date','created_at','last_modified_at','customer_name','customer_id','sales_rep','sales_rep_id','status','terms','location','location_id','currency','posting_period','created_from','territory','customer_location','po_check','transaction_type']::text[],ARRAY['amount','quantity','transaction_quantity','estimated_cost','estimated_gross_profit','gross_profit_margin','estimated_unit_cost','cost_estimate_type','price_level','item_name','item_id','units','unit_price']::text[],ARRAY['internal_id','document_number','transaction_date','created_at','last_modified_at','customer_name','customer_id','sales_rep','sales_rep_id','status','terms','location','location_id','amount','currency','posting_period','created_from','territory','customer_location','line_unique_key','quantity','transaction_quantity','po_check','estimated_cost','estimated_gross_profit','gross_profit_margin','estimated_unit_cost','cost_estimate_type','price_level','item_name','item_id','units','transaction_type','unit_price']::text[]);
CREATE TABLE eva_compact.sales_details_header (
 company_id uuid NOT NULL REFERENCES public.companies(id), doc bigint NOT NULL,
 document_number integer, transaction_date integer, created_at integer, last_modified_at integer, customer_name integer, customer_id bigint, sales_rep integer, sales_rep_id bigint, status integer, terms integer, location integer, location_id bigint, currency integer, posting_period integer, created_from integer, territory integer, customer_location integer, po_check integer, transaction_type integer,
 PRIMARY KEY(company_id,doc)
);
CREATE TABLE eva_compact.sales_details_line (
 company_id uuid NOT NULL, doc bigint NOT NULL, line bigint NOT NULL,
 amount numeric, quantity numeric, transaction_quantity numeric, estimated_cost numeric, estimated_gross_profit numeric, gross_profit_margin integer, estimated_unit_cost numeric, cost_estimate_type integer, price_level integer, item_name integer, item_id bigint, units integer, unit_price numeric,
 PRIMARY KEY(company_id,doc,line),
 FOREIGN KEY(company_id,doc) REFERENCES eva_compact.sales_details_header(company_id,doc)
);
-- Sparse original values for header differences, numeric lexical differences or optional extra rate.
-- Loader must reconstruct and compare every source field before committing.
CREATE TABLE eva_compact.sales_details_override (
 company_id uuid NOT NULL, doc bigint NOT NULL, line bigint NOT NULL,
 fields jsonb NOT NULL CHECK(jsonb_typeof(fields)='object' AND fields<>'{}'::jsonb),
 PRIMARY KEY(company_id,doc,line),
 FOREIGN KEY(company_id,doc,line) REFERENCES eva_compact.sales_details_line(company_id,doc,line)
);
CREATE INDEX ON eva_compact.sales_details_header(company_id,customer_id);
CREATE INDEX ON eva_compact.sales_details_line(company_id,item_id);

DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM eva_sync.sync_sources WHERE source='salesOrders' AND expected_headers=ARRAY['sales_order_id','sales_order_number','order_date','created_at','customer_name','sales_rep','status','terms','location','territory','customer_location','customer_route','item_name','quantity_ordered','transaction_quantity','quantity_committed','quantity_fulfilled','quantity_billed','quantity_packed','quantity_picked','price_level','line_amount','order_total','amount_unbilled','estimated_cost','estimated_gross_profit','gross_profit_margin','estimated_unit_cost','cost_estimate_type','ship_date','actual_ship_date','closed_at','po_check','is_closed','line_unique_key','line_id','exchange_rate','approval_status','ship_complete','to_be_fulfilled','auto_closed_backorder','transaction_type','customer_id','sales_rep_id','location_id','item_id','unit_price','units','item_description','last_modified_at','currency']::text[]) THEN RAISE EXCEPTION 'Source layout mismatch: salesOrders'; END IF;
END $$;
INSERT INTO eva_compact.source_layout VALUES ('salesOrders',ARRAY['sales_order_number','order_date','created_at','customer_name','sales_rep','status','terms','location','territory','customer_location','customer_route','order_total','po_check','exchange_rate','approval_status','transaction_type','customer_id','sales_rep_id','location_id','last_modified_at','currency']::text[],ARRAY['item_name','quantity_ordered','transaction_quantity','quantity_committed','quantity_fulfilled','quantity_billed','quantity_packed','quantity_picked','price_level','line_amount','amount_unbilled','estimated_cost','estimated_gross_profit','gross_profit_margin','estimated_unit_cost','cost_estimate_type','ship_date','actual_ship_date','closed_at','is_closed','line_id','ship_complete','to_be_fulfilled','auto_closed_backorder','item_id','unit_price','units','item_description']::text[],ARRAY['sales_order_id','sales_order_number','order_date','created_at','customer_name','sales_rep','status','terms','location','territory','customer_location','customer_route','item_name','quantity_ordered','transaction_quantity','quantity_committed','quantity_fulfilled','quantity_billed','quantity_packed','quantity_picked','price_level','line_amount','order_total','amount_unbilled','estimated_cost','estimated_gross_profit','gross_profit_margin','estimated_unit_cost','cost_estimate_type','ship_date','actual_ship_date','closed_at','po_check','is_closed','line_unique_key','line_id','exchange_rate','approval_status','ship_complete','to_be_fulfilled','auto_closed_backorder','transaction_type','customer_id','sales_rep_id','location_id','item_id','unit_price','units','item_description','last_modified_at','currency']::text[]);
CREATE TABLE eva_compact.sales_orders_header (
 company_id uuid NOT NULL REFERENCES public.companies(id), doc bigint NOT NULL,
 sales_order_number integer, order_date integer, created_at integer, customer_name integer, sales_rep integer, status integer, terms integer, location integer, territory integer, customer_location integer, customer_route integer, order_total numeric, po_check integer, exchange_rate numeric, approval_status integer, transaction_type integer, customer_id bigint, sales_rep_id bigint, location_id bigint, last_modified_at integer, currency integer,
 PRIMARY KEY(company_id,doc)
);
CREATE TABLE eva_compact.sales_orders_line (
 company_id uuid NOT NULL, doc bigint NOT NULL, line bigint NOT NULL,
 item_name integer, quantity_ordered numeric, transaction_quantity numeric, quantity_committed numeric, quantity_fulfilled numeric, quantity_billed numeric, quantity_packed numeric, quantity_picked numeric, price_level integer, line_amount numeric, amount_unbilled numeric, estimated_cost numeric, estimated_gross_profit numeric, gross_profit_margin integer, estimated_unit_cost numeric, cost_estimate_type integer, ship_date integer, actual_ship_date integer, closed_at integer, is_closed integer, line_id bigint, ship_complete integer, to_be_fulfilled integer, auto_closed_backorder integer, item_id bigint, unit_price numeric, units integer, item_description integer,
 PRIMARY KEY(company_id,doc,line),
 FOREIGN KEY(company_id,doc) REFERENCES eva_compact.sales_orders_header(company_id,doc)
);
-- Sparse original values for header differences, numeric lexical differences or optional extra rate.
-- Loader must reconstruct and compare every source field before committing.
CREATE TABLE eva_compact.sales_orders_override (
 company_id uuid NOT NULL, doc bigint NOT NULL, line bigint NOT NULL,
 fields jsonb NOT NULL CHECK(jsonb_typeof(fields)='object' AND fields<>'{}'::jsonb),
 PRIMARY KEY(company_id,doc,line),
 FOREIGN KEY(company_id,doc,line) REFERENCES eva_compact.sales_orders_line(company_id,doc,line)
);
CREATE INDEX ON eva_compact.sales_orders_header(company_id,customer_id);
CREATE INDEX ON eva_compact.sales_orders_line(company_id,item_id);

DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM eva_sync.sync_sources WHERE source='fulfillments' AND expected_headers=ARRAY['fulfillment_id','fulfillment_number','fulfillment_date','created_at','created_from','customer_name','sales_rep','status','location','territory','customer_location','customer_route','warehouse','item_name','quantity_base','transaction_quantity','quantity_picked','quantity_packed','quantity_fulfilled','picked_at','packed_at','ship_date','actual_ship_date','shipping_carrier','ship_via','tracking_number','shipment_number','shipping_city','shipping_state','shipping_zip','shipping_cost','actual_shipping_cost','po_check','line_unique_key','line_id','transaction_type','is_posting','package_count','package_weight_lbs','to_location','originating_order_number','customer_id','sales_rep_id','location_id','item_id','units','item_description','last_modified_at','source_transaction_id','source_transaction_number','source_transaction_date','source_transaction_type']::text[]) THEN RAISE EXCEPTION 'Source layout mismatch: fulfillments'; END IF;
END $$;
INSERT INTO eva_compact.source_layout VALUES ('fulfillments',ARRAY['fulfillment_number','fulfillment_date','created_at','created_from','customer_name','sales_rep','status','location','territory','customer_location','customer_route','shipping_carrier','ship_via','tracking_number','shipment_number','shipping_city','shipping_state','shipping_zip','shipping_cost','actual_shipping_cost','po_check','transaction_type','package_count','package_weight_lbs','customer_id','sales_rep_id','location_id','last_modified_at','source_transaction_id','source_transaction_number','source_transaction_date','source_transaction_type']::text[],ARRAY['warehouse','item_name','quantity_base','transaction_quantity','quantity_picked','quantity_packed','quantity_fulfilled','picked_at','packed_at','ship_date','actual_ship_date','line_id','is_posting','to_location','originating_order_number','item_id','units','item_description']::text[],ARRAY['fulfillment_id','fulfillment_number','fulfillment_date','created_at','created_from','customer_name','sales_rep','status','location','territory','customer_location','customer_route','warehouse','item_name','quantity_base','transaction_quantity','quantity_picked','quantity_packed','quantity_fulfilled','picked_at','packed_at','ship_date','actual_ship_date','shipping_carrier','ship_via','tracking_number','shipment_number','shipping_city','shipping_state','shipping_zip','shipping_cost','actual_shipping_cost','po_check','line_unique_key','line_id','transaction_type','is_posting','package_count','package_weight_lbs','to_location','originating_order_number','customer_id','sales_rep_id','location_id','item_id','units','item_description','last_modified_at','source_transaction_id','source_transaction_number','source_transaction_date','source_transaction_type']::text[]);
CREATE TABLE eva_compact.item_fulfillments_header (
 company_id uuid NOT NULL REFERENCES public.companies(id), doc bigint NOT NULL,
 fulfillment_number integer, fulfillment_date integer, created_at integer, created_from integer, customer_name integer, sales_rep integer, status integer, location integer, territory integer, customer_location integer, customer_route integer, shipping_carrier integer, ship_via integer, tracking_number integer, shipment_number integer, shipping_city integer, shipping_state integer, shipping_zip integer, shipping_cost numeric, actual_shipping_cost numeric, po_check integer, transaction_type integer, package_count numeric, package_weight_lbs numeric, customer_id bigint, sales_rep_id bigint, location_id bigint, last_modified_at integer, source_transaction_id bigint, source_transaction_number integer, source_transaction_date integer, source_transaction_type integer,
 PRIMARY KEY(company_id,doc)
);
CREATE TABLE eva_compact.item_fulfillments_line (
 company_id uuid NOT NULL, doc bigint NOT NULL, line bigint NOT NULL,
 warehouse integer, item_name integer, quantity_base numeric, transaction_quantity numeric, quantity_picked numeric, quantity_packed numeric, quantity_fulfilled numeric, picked_at integer, packed_at integer, ship_date integer, actual_ship_date integer, line_id bigint, is_posting integer, to_location integer, originating_order_number integer, item_id bigint, units integer, item_description integer,
 PRIMARY KEY(company_id,doc,line),
 FOREIGN KEY(company_id,doc) REFERENCES eva_compact.item_fulfillments_header(company_id,doc)
);
-- Sparse original values for header differences, numeric lexical differences or optional extra rate.
-- Loader must reconstruct and compare every source field before committing.
CREATE TABLE eva_compact.item_fulfillments_override (
 company_id uuid NOT NULL, doc bigint NOT NULL, line bigint NOT NULL,
 fields jsonb NOT NULL CHECK(jsonb_typeof(fields)='object' AND fields<>'{}'::jsonb),
 PRIMARY KEY(company_id,doc,line),
 FOREIGN KEY(company_id,doc,line) REFERENCES eva_compact.item_fulfillments_line(company_id,doc,line)
);
CREATE INDEX ON eva_compact.item_fulfillments_header(company_id,customer_id);
CREATE INDEX ON eva_compact.item_fulfillments_line(company_id,item_id);

DO $$ DECLARE r record; BEGIN
 FOR r IN SELECT tablename FROM pg_tables WHERE schemaname='eva_compact' LOOP
 EXECUTE format('ALTER TABLE eva_compact.%I ENABLE ROW LEVEL SECURITY',r.tablename);
 END LOOP;
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA eva_compact FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA eva_compact FROM PUBLIC, anon, authenticated;
COMMIT;
