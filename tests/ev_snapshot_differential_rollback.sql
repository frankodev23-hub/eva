BEGIN;
DO $test$
DECLARE c uuid; src text; tbl text; keys text[]; p jsonb; q jsonb; payloads jsonb; v jsonb; k jsonb; j uuid; r uuid; first_run uuid; actual_run uuid; result jsonb; base_time timestamptz; phase int; field text; n int;
BEGIN
 SELECT id INTO STRICT c FROM public.companies WHERE lower(btrim(name))='cad import inc' AND netsuite_account='5616726';
 IF EXISTS(SELECT 1 FROM eva_sync.scheduler_pilot WHERE company_id=c AND expires_at>clock_timestamp()) OR EXISTS(SELECT 1 FROM eva_sync.sync_runs WHERE company_id=c AND status='running') THEN RAISE EXCEPTION 'Pause todos los programadores y espere que termine el turno'; END IF;
 FOR src,tbl,keys IN SELECT source,target_table,key_fields FROM eva_sync.sync_sources WHERE snapshot ORDER BY source LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended(c::text||':'||src,0));
  EXECUTE format('SELECT payload FROM eva_sync.%I WHERE company_id=$1 LIMIT 1',tbl) INTO p USING c;
  IF p IS NULL THEN RAISE EXCEPTION 'Sin referencia %',src; END IF;
  p:=jsonb_set(p,ARRAY[keys[1]],to_jsonb('EV_TEST_'||gen_random_uuid()::text));
  q:=jsonb_set(p,ARRAY[keys[1]],to_jsonb('EV_TEST_'||gen_random_uuid()::text));
  field:=CASE src WHEN 'customers' THEN 'balance' WHEN 'customerBalances' THEN 'balance' WHEN 'items' THEN 'base_price' ELSE 'quantity_available' END;
  p:=p||jsonb_build_object(field,'100'); q:=q||jsonb_build_object(field,'100');
  SELECT greatest(clock_timestamp(),max(started_at))+interval '1 second' INTO base_time FROM eva_sync.sync_runs WHERE company_id=c AND source=src;
  FOR phase IN 1..3 LOOP
   IF phase=1 THEN payloads:=jsonb_build_array(p,q); ELSE payloads:=jsonb_build_array(p,q||jsonb_build_object(field,'125'),jsonb_set(p,ARRAY[keys[1]],to_jsonb('EV_TEST_'||first_run::text))); END IF;
   n:=jsonb_array_length(payloads);
   INSERT INTO eva_sync.sync_jobs(company_id,source,mode,status) VALUES(c,src,'all','succeeded') RETURNING id INTO j;
   INSERT INTO eva_sync.sync_runs(company_id,job_id,source,started_at,finished_at,status,expected_rows,received_rows,stage_manifest) VALUES(c,j,src,base_time,base_time,'validated',n,n,encode(sha256(convert_to(payloads::text,'UTF8')),'hex')) RETURNING id INTO r;
   INSERT INTO eva_sync.sync_batches VALUES(c,r,0,n,encode(sha256(convert_to(payloads::text,'UTF8')),'hex'));
   FOR v IN SELECT value FROM jsonb_array_elements(payloads) LOOP
    SELECT jsonb_agg(coalesce(btrim(v->>a.key),'') ORDER BY a.ord) INTO k FROM unnest(keys) WITH ORDINALITY a(key,ord);
    INSERT INTO eva_sync.staging_rows VALUES(c,r,0,k,v);
   END LOOP;
   result:=eva_sync.ev_incremental_load(c,src,r);
   IF phase=1 THEN first_run:=r; END IF;
   IF (result->>'new_rows')::int IS DISTINCT FROM (CASE phase WHEN 1 THEN 2 WHEN 2 THEN 1 ELSE 0 END) OR (result->>'modified_rows')::int IS DISTINCT FROM (CASE WHEN phase=2 THEN 1 ELSE 0 END) OR (result->>'unchanged_rows')::int IS DISTINCT FROM (CASE phase WHEN 1 THEN 0 WHEN 2 THEN 1 ELSE 3 END) OR (result->>'changed_or_reversioned')::int IS DISTINCT FROM (CASE WHEN phase=3 THEN 0 ELSE 2 END) THEN RAISE EXCEPTION 'Conteos incorrectos % / %: %',src,phase,result; END IF;
   EXECUTE format('SELECT run_id FROM eva_sync.%I WHERE company_id=$1 AND %I=$2',tbl,keys[1]) INTO actual_run USING c,p->>keys[1];
   IF actual_run IS DISTINCT FROM first_run THEN RAISE EXCEPTION 'Reescritura de fila idéntica %',src; END IF;
   base_time:=base_time+interval '1 second';
  END LOOP;
 END LOOP;
END $test$;
ROLLBACK;
SELECT 'PASS: 4 fuentes, 12 escenarios; cambios revertidos' AS resultado;
