begin;
create or replace function eva_sync.ev_incremental_load(target_company uuid,target_source text,target_run uuid) returns jsonb
language plpgsql set search_path='' as $$
declare s eva_sync.sync_sources%rowtype; r eva_sync.sync_runs%rowtype;
 new_rows bigint; modified_rows bigint; unchanged_rows bigint; keys text; join_keys text; actual bigint; matched bigint; affected bigint; n_batches bigint; n_sum bigint;
 field text; fields text[]; before_sum numeric; after_sum numeric; before_count bigint; after_count bigint;
begin
 if not exists(select 1 from public.companies c where c.id=target_company and c.netsuite_account='5616726' and lower(btrim(c.name))='cad import inc') then raise exception 'Empresa no autorizada'; end if;
 select * into strict s from eva_sync.sync_sources where source=target_source;
 perform pg_advisory_xact_lock(hashtextextended(target_company::text||':'||target_source,0));
 if exists(select 1 from eva_sync.sync_runs where company_id=target_company and source=target_source and status='running') then raise exception 'Importación activa'; end if;
 select * into strict r from eva_sync.sync_runs where company_id=target_company and source=target_source and status='validated' and stage_manifest is not null and id=target_run for update;
 if s.snapshot and exists(select 1 from eva_sync.publication_pilot p join eva_sync.sync_runs prior on prior.company_id=p.company_id and prior.id=p.run_id where p.company_id=target_company and p.source=target_source and prior.id<>r.id and prior.started_at>=r.started_at) then raise exception 'Captura anterior a publicación vigente'; end if;
 select count(*) into actual from eva_sync.staging_rows where company_id=target_company and run_id=r.id;
 select count(*),coalesce(sum(row_count),0) into n_batches,n_sum from eva_sync.sync_batches where company_id=target_company and run_id=r.id;
 if actual=0 or actual is distinct from r.expected_rows or actual is distinct from r.received_rows or actual<>n_sum or n_batches<>ceil(actual/500.0) then raise exception 'Staging incompleto'; end if;
 select string_agg(format('%I',k),',' order by ord),string_agg(format('t.%I=st.row_key->>%s',k,ord-1),' and ' order by ord) into keys,join_keys from unnest(s.key_fields) with ordinality as a(k,ord);
 execute format('select count(*) filter(where t.company_id is null), count(*) filter(where t.company_id is not null and t.payload is distinct from st.payload), count(*) filter(where t.company_id is not null and t.payload=st.payload) from eva_sync.staging_rows st left join eva_sync.%I t on t.company_id=st.company_id and %s where st.company_id=$1 and st.run_id=$2',s.target_table,join_keys) into new_rows,modified_rows,unchanged_rows using target_company,r.id;
 -- Reject an entire run if it would replace a newer staged version.
 execute format('select count(*) from eva_sync.%I t join eva_sync.staging_rows st on st.company_id=t.company_id and %s join eva_sync.sync_runs old on old.company_id=t.company_id and old.id=t.run_id where st.company_id=$1 and st.run_id=$2 and t.run_id<>$2 and (old.started_at >= $3 or (not $4 and (eva_sync.ev_modified(st.payload->>''last_modified_at'') is null or eva_sync.ev_modified(t.payload->>''last_modified_at'') is null or eva_sync.ev_modified(st.payload->>''last_modified_at'') < eva_sync.ev_modified(t.payload->>''last_modified_at''))))',s.target_table,join_keys) into matched using target_company,r.id,r.started_at,s.snapshot;
 if matched<>0 then raise exception 'Versión antigua o fecha no verificable: % filas',matched; end if;
 if s.snapshot and new_rows=0 and modified_rows=0 then
  affected:=0;
 else
 execute format('insert into eva_sync.%I as t(company_id,run_id,payload) select company_id,run_id,payload from eva_sync.staging_rows where company_id=$1 and run_id=$2 on conflict(company_id,%s) do update set run_id=excluded.run_id,payload=excluded.payload,updated_at=now() where t.payload is distinct from excluded.payload or (not $3 and t.run_id is distinct from excluded.run_id)',s.target_table,keys) using target_company,r.id,s.snapshot;
 get diagnostics affected=row_count;
 end if;
 if s.snapshot and affected<>new_rows+modified_rows then raise exception 'Conteo diferencial inconsistente'; end if;
 execute format('select count(*) from eva_sync.%I t join eva_sync.staging_rows st on st.company_id=t.company_id and %s and st.payload=t.payload where st.company_id=$1 and st.run_id=$2',s.target_table,join_keys) into matched using target_company,r.id;
 if matched<>actual then raise exception 'Contenido destino inconsistente'; end if;
 insert into eva_sync.sync_reconciliation values(target_company,r.id,'incremental_load_rows',actual,matched,'matched') on conflict(company_id,run_id,metric) do update set expected=excluded.expected,observed=excluded.observed,status=excluded.status;
 fields:=case target_source
 when 'customers' then array['balance','overdue_balance','credit_limit']
 when 'invoices' then array['amount','amount_paid','amount_remaining']
 when 'creditMemos' then array['amount','amount_paid','amount_remaining']
 when 'payments' then array['amount']
 when 'salesDetails' then array['amount','quantity','transaction_quantity','estimated_cost','estimated_gross_profit']
 when 'items' then array['base_price','average_cost']
 when 'inventory' then array['quantity_on_hand','quantity_available','inventory_value']
 when 'customerBalances' then array['balance','overdue_balance','current_balance']
 when 'paymentApplications' then array['applied_amount']
 when 'salesOrders' then array['line_amount','quantity_ordered','transaction_quantity']
 when 'fulfillments' then array['quantity_base','transaction_quantity'] end;
 foreach field in array fields loop
  select sum(eva_sync.ev_numeric(payload->>field)),count(eva_sync.ev_numeric(payload->>field)) into before_sum,before_count from eva_sync.staging_rows where company_id=target_company and run_id=r.id;
  execute format('select sum(eva_sync.ev_numeric(t.payload->>$3)),count(eva_sync.ev_numeric(t.payload->>$3)) from eva_sync.%I t join eva_sync.staging_rows st on st.company_id=t.company_id and %s where st.company_id=$1 and st.run_id=$2',s.target_table,join_keys) into after_sum,after_count using target_company,r.id,field;
  if before_sum is distinct from after_sum or before_count<>after_count then raise exception 'Conciliación de transferencia fallida: %',field; end if;
  insert into eva_sync.sync_reconciliation values(target_company,r.id,'transfer_sum:'||field,before_sum,after_sum,case when before_count=0 then 'not_applicable' else 'matched' end) on conflict(company_id,run_id,metric) do update set expected=excluded.expected,observed=excluded.observed,status=excluded.status;
 end loop;
 return jsonb_build_object('source',target_source,'run_id',r.id,'rows',actual,'changed_or_reversioned',affected,'new_rows',new_rows,'modified_rows',modified_rows,'unchanged_rows',unchanged_rows,'provisional',true,'completeness_verified',r.completeness_verified);
end $$;
commit;
