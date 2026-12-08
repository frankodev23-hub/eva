-- Run as database administrator in SQL Editor, as a single script.
-- All synthetic writes are rolled back, including on assertion failure.
BEGIN;
DO $test$
DECLARE
 c uuid; src text; tbl text; keys text[]; k jsonb; p jsonb; q jsonb;
 j uuid; r uuid; old_r uuid; original_run uuid; result jsonb; actual jsonb;
 scenario text; field text; base_time timestamptz; n int; rejected boolean;
BEGIN
 SELECT id INTO STRICT c FROM public.companies WHERE lower(btrim(name))='cad import inc' AND netsuite_account='5616726';
 IF EXISTS (SELECT 1 FROM eva_sync.sync_runs WHERE company_id=c AND status='running') THEN RAISE EXCEPTION 'Detenga las importaciones antes de probar'; END IF;
 FOR src,tbl,keys IN SELECT source,target_table,key_fields FROM eva_sync.sync_sources WHERE source IN ('invoices','payments','inventory','customerBalances') ORDER BY source LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended(c::text||':'||src,0));
  EXECUTE format('SELECT payload,run_id FROM eva_sync.%I WHERE company_id=$1 ORDER BY updated_at DESC LIMIT 1',tbl) INTO p,original_run USING c;
  IF p IS NULL THEN RAISE EXCEPTION 'Sin datos de referencia: %',src; END IF;
  SELECT greatest(clock_timestamp(),max(started_at))+interval '1 second' INTO base_time FROM eva_sync.sync_runs WHERE company_id=c AND source=src;
  -- Synthetic key, never a real NetSuite ID. Preserve all other headers.
  p:=jsonb_set(p,ARRAY[keys[1]],to_jsonb('EV_TEST_'||gen_random_uuid()::text));
  p:=p||jsonb_build_object('last_modified_at','12/01/2026 1:00 pm');
  field:=CASE src WHEN 'inventory' THEN 'quantity_available' WHEN 'customerBalances' THEN 'balance' ELSE 'amount' END;
  p:=p||jsonb_build_object(field,'100.00');
  IF src='invoices' THEN p:=p||jsonb_build_object('amount_paid','0','amount_remaining','100.00','status','Open'); END IF;
  IF src='customerBalances' THEN p:=p||jsonb_build_object('overdue_balance','0','current_balance','100.00'); END IF;
  SELECT jsonb_agg(coalesce(btrim(p->>a.key), '') ORDER BY a.ord) INTO k FROM unnest(keys) WITH ORDINALITY a(key,ord);
  old_r:=NULL;
  FOREACH scenario IN ARRAY ARRAY['insert','update','stale','invalid_numeric'] LOOP
   q:=p;
   IF scenario='update' THEN
    q:=p||jsonb_build_object('last_modified_at','12/02/2026 1:00 pm',field,'125.00');
    IF src='invoices' THEN q:=q||jsonb_build_object('amount_paid','125.00','amount_remaining','0','status','Paid in Full'); END IF;
    IF src='customerBalances' THEN q:=q||jsonb_build_object('current_balance','125.00'); END IF;
   ELSIF scenario='invalid_numeric' THEN q:=p||jsonb_build_object('last_modified_at','12/03/2026 1:00 pm',field,'INVALID'); END IF;
   IF scenario='stale' THEN r:=old_r;
   ELSE
    INSERT INTO eva_sync.sync_jobs(company_id,source,mode,status) VALUES(c,src,CASE WHEN src IN ('inventory','customerBalances') THEN 'all' ELSE 'today' END,'succeeded') RETURNING id INTO j;
    INSERT INTO eva_sync.sync_runs(company_id,job_id,source,started_at,finished_at,status,expected_rows,received_rows,stage_manifest) VALUES(c,j,src,base_time,base_time,'validated',1,1,encode(sha256(convert_to(q::text,'UTF8')),'hex')) RETURNING id INTO r;
    INSERT INTO eva_sync.sync_batches VALUES(c,r,0,1,encode(sha256(convert_to(jsonb_build_array(q)::text,'UTF8')),'hex'));
    INSERT INTO eva_sync.staging_rows VALUES(c,r,0,k,q);
    base_time:=base_time+interval '1 second';
   END IF;
   IF scenario IN ('stale','invalid_numeric') THEN
    rejected:=false;
    BEGIN
     PERFORM eva_sync.ev_incremental_load(c,src,r);
    EXCEPTION WHEN raise_exception THEN
     IF (scenario='stale' AND SQLERRM LIKE 'Versión antigua o fecha no verificable:%') OR (scenario='invalid_numeric' AND SQLERRM='Formato numérico EV no reconocido') THEN rejected:=true; ELSE RAISE; END IF;
    END;
    IF NOT rejected THEN RAISE EXCEPTION 'No rechazó % / %',src,scenario; END IF;
    EXECUTE format('SELECT payload FROM eva_sync.%I WHERE company_id=$1 AND %I=$2',tbl,keys[1]) INTO actual USING c,p->>keys[1];
    IF actual->>field IS DISTINCT FROM '125.00' THEN RAISE EXCEPTION 'Cambió dato tras rechazo: %',src; END IF;
   ELSE
    result:=eva_sync.ev_incremental_load(c,src,r);
    IF (result->>'changed_or_reversioned')::int IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'Cambio esperado: % / %',src,scenario; END IF;
    EXECUTE format('SELECT payload FROM eva_sync.%I WHERE company_id=$1 AND %I=$2',tbl,keys[1]) INTO actual USING c,p->>keys[1];
    IF actual IS DISTINCT FROM q THEN RAISE EXCEPTION 'Contenido incorrecto: % / %',src,scenario; END IF;
    result:=eva_sync.ev_incremental_load(c,src,r);
    IF (result->>'changed_or_reversioned')::int IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'Repetición incorrecta: %',src; END IF;
    IF scenario='insert' THEN old_r:=r; END IF;
   END IF;
   RAISE NOTICE 'PASS % / %',src,scenario;
  END LOOP;
 END LOOP;
 RAISE NOTICE 'PASS: 16 escenarios y 8 repeticiones; se ejecutará ROLLBACK';
END $test$;
ROLLBACK;
SELECT 'PASS: pruebas completadas y cambios revertidos' AS resultado;
