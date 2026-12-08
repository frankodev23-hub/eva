DO $$
DECLARE s record; f text; typ text; expr text; hcols text; lcols text; hexprs text; lexprs text; checks text; header_fields text[]; line_fields text[]; n bigint; docs bigint; bad bigint; b bigint; hb bigint; lb bigint; db bigint; results jsonb := '[]'; total numeric := 0; total_reused numeric := 0; total_half numeric := 0; is_header boolean; is_num boolean; sample_company uuid := current_setting('eva.test_company_id')::uuid;
BEGIN
 PERFORM set_config('lock_timeout','5s',true);
 FOR s IN SELECT * FROM (VALUES ('salesDetails','sales_details','internal_id',7623374::bigint),('salesOrders','sales_orders','sales_order_id',7480566::bigint),('fulfillments','item_fulfillments','fulfillment_id',6546009::bigint)) v(source,table_name,id_field,historical_rows) LOOP
 CREATE TEMP TABLE ev_norm_raw ON COMMIT DROP AS SELECT 0::bigint AS doc,0::bigint AS line, '{}'::jsonb AS payload WITH NO DATA;
 EXECUTE format('INSERT INTO ev_norm_raw SELECT %I::bigint,line_unique_key::bigint,payload FROM eva_sync.%I WHERE company_id=$1',s.id_field,s.table_name) USING sample_company;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n=0 THEN RAISE EXCEPTION 'No sample: %',s.source; END IF;
 ALTER TABLE ev_norm_raw ADD PRIMARY KEY(doc,line);
 CREATE TEMP TABLE ev_norm_dict(field text NOT NULL, id integer GENERATED ALWAYS AS IDENTITY, value text NOT NULL, PRIMARY KEY(id), UNIQUE(field,value)) ON COMMIT DROP;
 hcols := 'doc bigint PRIMARY KEY'; lcols := 'doc bigint NOT NULL,line bigint NOT NULL'; hexprs := 'r.doc'; lexprs := 'r.doc,r.line'; checks := 'false'; header_fields := '{}'; line_fields := '{}';
 FOR f IN SELECT unnest(expected_headers) FROM eva_sync.sync_sources WHERE source=s.source LOOP
 IF f IN (s.id_field,'line_unique_key') THEN CONTINUE; END IF;
 is_num := f IN ('amount','quantity','transaction_quantity','estimated_cost','estimated_gross_profit','estimated_unit_cost','unit_price','quantity_ordered','quantity_committed','quantity_fulfilled','quantity_billed','quantity_packed','quantity_picked','line_amount','order_total','amount_unbilled','exchange_rate','quantity_base','shipping_cost','actual_shipping_cost','package_count','package_weight_lbs');
 IF f IN ('customer_id','sales_rep_id','location_id','item_id','source_transaction_id','line_id') THEN
 typ := 'bigint'; expr := format('nullif(btrim(r.payload->>%L),'''')::bigint',f);
 ELSIF is_num THEN typ := 'numeric'; expr := format('eva_sync.ev_numeric(r.payload->>%L)',f);
 ELSE
 typ := 'integer';
 INSERT INTO ev_norm_dict(field,value) SELECT DISTINCT f,payload->>f FROM ev_norm_raw WHERE payload->>f IS NOT NULL;
 expr := format('(SELECT d.id FROM ev_norm_dict d WHERE d.field=%L AND d.value=r.payload->>%L)',f,f);
 END IF;
 -- Only candidate document attributes may move to the header; retain varying values on lines.
 is_header := f IN ('document_number','transaction_date','created_at','last_modified_at','customer_name','customer_id','sales_rep','sales_rep_id','status','terms','location','location_id','territory','customer_location','customer_route','currency','posting_period','transaction_type','sales_order_number','order_date','order_total','fulfillment_number','fulfillment_date','created_from','source_transaction_id','source_transaction_number','source_transaction_date','source_transaction_type','shipping_city','shipping_state','shipping_zip','shipping_carrier','ship_via','tracking_number','shipment_number','shipping_cost','actual_shipping_cost','package_count','package_weight_lbs','exchange_rate','approval_status','po_check');
 IF is_header THEN
 EXECUTE format('SELECT count(*) FROM (SELECT doc FROM ev_norm_raw GROUP BY doc HAVING count(DISTINCT payload->>%L)>1 OR (count(payload->>%L)>0 AND count(payload->>%L)<count(*))) q',f,f,f) INTO bad;
 is_header := bad=0;
 END IF;
 IF is_header THEN hcols:=hcols||format(',%I %s',f,typ); hexprs:=hexprs||','||expr; header_fields:=array_append(header_fields,f);
 ELSE lcols:=lcols||format(',%I %s',f,typ); lexprs:=lexprs||','||expr; line_fields:=array_append(line_fields,f); END IF;
 checks:=checks||format(' OR %s.%I IS DISTINCT FROM %s',CASE WHEN is_header THEN 'h' ELSE 'l' END,f,expr);
 END LOOP;
 EXECUTE 'CREATE TEMP TABLE ev_norm_header ('||hcols||') ON COMMIT DROP';
 EXECUTE 'CREATE TEMP TABLE ev_norm_line ('||lcols||',PRIMARY KEY(doc,line)) ON COMMIT DROP';
 EXECUTE 'INSERT INTO ev_norm_header SELECT DISTINCT ON (r.doc) '||hexprs||' FROM ev_norm_raw r ORDER BY r.doc,r.line';
 GET DIAGNOSTICS docs=ROW_COUNT;
 EXECUTE 'INSERT INTO ev_norm_line SELECT '||lexprs||' FROM ev_norm_raw r';
 GET DIAGNOSTICS bad=ROW_COUNT;
 IF bad<>n THEN RAISE EXCEPTION 'Line count mismatch'; END IF;
 EXECUTE 'SELECT count(*) FROM ev_norm_raw r JOIN ev_norm_line l USING(doc,line) JOIN ev_norm_header h USING(doc) WHERE '||checks INTO bad;
 IF bad<>0 THEN RAISE EXCEPTION 'Value mismatch: %',s.source; END IF;
 -- Include representative reporting indexes, and tenant UUID in both persistent-shaped tables.
 EXECUTE format('ALTER TABLE %I ADD COLUMN company_id uuid NOT NULL DEFAULT %L::uuid', 'ev_norm_header', sample_company);
 EXECUTE format('ALTER TABLE %I ADD COLUMN company_id uuid NOT NULL DEFAULT %L::uuid', 'ev_norm_line', sample_company);
 ALTER TABLE ev_norm_header DROP CONSTRAINT ev_norm_header_pkey, ADD PRIMARY KEY(company_id,doc);
 ALTER TABLE ev_norm_line DROP CONSTRAINT ev_norm_line_pkey, ADD PRIMARY KEY(company_id,doc,line);
 IF 'customer_id'=ANY(header_fields) THEN CREATE INDEX ON ev_norm_header(company_id,customer_id); END IF;
 IF 'item_id'=ANY(line_fields) THEN CREATE INDEX ON ev_norm_line(company_id,item_id); END IF;
 -- Rewrite to measure actual tenant column storage, not missing-value metadata.
 CREATE TEMP TABLE ev_norm_h_measure (LIKE ev_norm_header INCLUDING ALL) ON COMMIT DROP;
 INSERT INTO ev_norm_h_measure SELECT * FROM ev_norm_header;
 CREATE TEMP TABLE ev_norm_l_measure (LIKE ev_norm_line INCLUDING ALL) ON COMMIT DROP;
 INSERT INTO ev_norm_l_measure SELECT * FROM ev_norm_line;
 hb:=pg_total_relation_size('pg_temp.ev_norm_h_measure'); lb:=pg_total_relation_size('pg_temp.ev_norm_l_measure'); db:=pg_total_relation_size('pg_temp.ev_norm_dict'); b:=hb+lb+db;
 total:=total+b::numeric/n*s.historical_rows/1073741824;
 total_reused:=total_reused+((hb+lb)::numeric/n*s.historical_rows+db)/1073741824;
 total_half:=total_half+((hb+lb+db*0.5)::numeric/n*s.historical_rows+db*0.5)/1073741824;
 results:=results||jsonb_build_array(jsonb_build_object('source',s.source,'sample_rows',n,'documents',docs,'header_bytes',hb,'line_bytes',lb,'dictionary_bytes',db,'bytes_per_row',round(b::numeric/n,2),'projected_gib',round(b::numeric/n*s.historical_rows/1073741824,3),'projected_reused_dictionary_gib',round(((hb+lb)::numeric/n*s.historical_rows+db)/1073741824,3),'projected_half_linear_dictionary_gib',round(((hb+lb+db*0.5)::numeric/n*s.historical_rows+db*0.5)/1073741824,3),'header_fields',header_fields,'line_fields',line_fields));
 DROP TABLE ev_norm_h_measure,ev_norm_l_measure,ev_norm_header,ev_norm_line,ev_norm_dict,ev_norm_raw;
 END LOOP;
 RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='EV_CAPACITY_SCENARIOS_OK (rollback intencional): '||jsonb_build_object('sources',results,'total_linear_gib',round(total,3),'total_reused_dictionary_gib',round(total_reused,3),'total_half_linear_dictionary_gib',round(total_half,3))::text;
END $$;
