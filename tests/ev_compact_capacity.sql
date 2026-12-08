DO $$
DECLARE s record; cols text; exprs text; n bigint; b bigint; bad bigint; f text; typ text; expr text; sample_company uuid := current_setting('eva.test_company_id')::uuid;
BEGIN
 PERFORM set_config('lock_timeout','5s',true);
 CREATE TEMP TABLE ev_capacity_result(source text, sample_rows bigint, bytes bigint, bytes_per_row numeric, historical_rows bigint, projected_gib numeric) ON COMMIT DROP;
 FOR s IN SELECT * FROM (VALUES
 ('salesDetails','sales_details','internal_id',7623374::bigint),
 ('salesOrders','sales_orders','sales_order_id',7480566::bigint),
 ('fulfillments','item_fulfillments','fulfillment_id',6546009::bigint)
 ) AS v(source,table_name,id_field,historical_rows) LOOP
 cols := 'company_id uuid not null'; exprs := 'company_id';
 FOR f IN SELECT unnest(expected_headers) FROM eva_sync.sync_sources WHERE source=s.source LOOP
 -- Keep every declared source field. No rounding or truncation.
 IF f IN ('internal_id','sales_order_id','fulfillment_id','line_unique_key','customer_id','sales_rep_id','location_id','item_id','source_transaction_id','line_id') THEN
 typ := 'bigint'; expr := format('nullif(btrim(payload->>%L),'''')::bigint',f);
 ELSIF f IN ('amount','quantity','transaction_quantity','estimated_cost','estimated_gross_profit','estimated_unit_cost','unit_price','quantity_ordered','quantity_committed','quantity_fulfilled','quantity_billed','quantity_packed','quantity_picked','line_amount','order_total','amount_unbilled','exchange_rate','quantity_base','shipping_cost','actual_shipping_cost','package_count','package_weight_lbs') THEN
 typ := 'numeric'; expr := format('eva_sync.ev_numeric(payload->>%L)',f);
 ELSE
 typ := 'text'; expr := format('payload->>%L',f);
 END IF;
 cols := cols || format(', %I %s',f,typ); exprs := exprs || ', ' || expr;
 END LOOP;
 EXECUTE format('CREATE TEMP TABLE %I (%s, PRIMARY KEY(company_id,%I,line_unique_key))', 'ev_bench_'||s.table_name,cols,s.id_field);
 EXECUTE format('INSERT INTO pg_temp.%I SELECT %s FROM eva_sync.%I WHERE company_id=$1','ev_bench_'||s.table_name,exprs,s.table_name) USING sample_company;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n=0 THEN RAISE EXCEPTION 'No sample for %',s.source; END IF;
 EXECUTE format('SELECT count(*) FROM eva_sync.%I WHERE company_id=$1',s.table_name) INTO bad USING sample_company;
 IF n<>bad THEN RAISE EXCEPTION 'Count mismatch'; END IF;
 -- Verify every typed numeric field against original payload, row by row.
 FOR f IN SELECT unnest(expected_headers) FROM eva_sync.sync_sources WHERE source=s.source LOOP
 IF f IN ('amount','quantity','transaction_quantity','estimated_cost','estimated_gross_profit','estimated_unit_cost','unit_price','quantity_ordered','quantity_committed','quantity_fulfilled','quantity_billed','quantity_packed','quantity_picked','line_amount','order_total','amount_unbilled','exchange_rate','quantity_base','shipping_cost','actual_shipping_cost','package_count','package_weight_lbs') THEN
 EXECUTE format('SELECT count(*) FROM pg_temp.%I t JOIN eva_sync.%I o ON o.company_id=t.company_id AND o.%I=t.%I::text AND o.line_unique_key=t.line_unique_key::text WHERE t.%I IS DISTINCT FROM eva_sync.ev_numeric(o.payload->>%L)','ev_bench_'||s.table_name,s.table_name,s.id_field,s.id_field,f,f) INTO bad;
 IF bad<>0 THEN RAISE EXCEPTION 'Numeric mismatch %',f; END IF;
 END IF;
 END LOOP;
 EXECUTE format('SELECT count(*) FROM pg_temp.%I t JOIN eva_sync.%I o ON o.company_id=t.company_id AND o.%I=t.%I::text AND o.line_unique_key=t.line_unique_key::text','ev_bench_'||s.table_name,s.table_name,s.id_field,s.id_field) INTO bad;
 IF bad<>n THEN RAISE EXCEPTION 'Key conversion mismatch'; END IF;
 b := pg_total_relation_size(format('pg_temp.%I','ev_bench_'||s.table_name)::regclass);
 INSERT INTO pg_temp.ev_capacity_result VALUES(s.source,n,b,round(b::numeric/n,2),s.historical_rows,round(b::numeric/n*s.historical_rows/1073741824,3));
 END LOOP;
 RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'EV_CAPACITY_OK (rollback intencional): ' || (SELECT jsonb_build_object('sources',jsonb_agg(to_jsonb(r) ORDER BY source),'total_projected_gib',sum(projected_gib))::text FROM pg_temp.ev_capacity_result r);
END $$;
