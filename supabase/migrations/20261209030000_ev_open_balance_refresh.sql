begin;
insert into eva_sync.sync_sources(source,search_id,target_table,key_fields,expected_headers,snapshot,interval_minutes)
select 'openInvoices',2883,'open_invoice_capture',key_fields,expected_headers,true,5 from eva_sync.sync_sources where source='invoices'
union all select 'openCreditMemos',2884,'open_credit_capture',key_fields,expected_headers,true,5 from eva_sync.sync_sources where source='creditMemos';
update eva_sync.sync_sources set interval_minutes=5 where source='customerBalances';
-- Compact metadata only; raw documents remain in their existing tables.
create table eva_sync.open_balance_seen(company_id uuid not null,source text not null,internal_id text not null,last_seen_run uuid not null,modified timestamp not null,amount_paid text not null,amount_remaining text not null,primary key(company_id,source,internal_id));
alter table eva_sync.open_balance_seen enable row level security;
revoke all on eva_sync.open_balance_seen from public,anon,authenticated;
create function public.ev_refresh_open_documents(target_company uuid,holder uuid,target_source text,rows jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare base_source text; tbl text; n integer; j uuid; r uuid; raw_j uuid; raw_r uuid; changed bigint; missing bigint; result jsonb;
begin
 perform public.ev_stage_authorize(target_company);
 perform 1 from eva_sync.scheduler_pilot where company_id=target_company and lease_id=holder and expires_at>clock_timestamp() for update;
 if not found then raise exception 'Turno vencido'; end if;
 case target_source when 'openInvoices' then base_source:='invoices';tbl:='invoices'; when 'openCreditMemos' then base_source:='creditMemos';tbl:='credit_memos'; else raise exception 'Fuente inválida'; end case;
 perform pg_advisory_xact_lock(hashtextextended(target_company::text||':'||base_source,0));
 if exists(select 1 from eva_sync.sync_runs where company_id=target_company and source=base_source and status='running') then raise exception 'Importación activa'; end if;
 if jsonb_typeof(rows) is distinct from 'array' then raise exception 'Captura inválida'; end if;
 n:=jsonb_array_length(rows);
 if n not between 1 and 30000 then raise exception 'Captura vacía o excesiva'; end if;
 if exists(select 1 from jsonb_array_elements(rows) x where jsonb_typeof(x)<>'object' or coalesce(x->>'internal_id','') !~ '^[1-9][0-9]*$' or coalesce(x->>'customer_id','') !~ '^[1-9][0-9]*$' or coalesce(x->>'document_number','')='' or x->>'status' is distinct from 'Open' or x->>'currency' is distinct from 'USD' or eva_sync.ev_modified(x->>'last_modified_at') is null or eva_sync.ev_numeric(x->>'amount') is null or eva_sync.ev_numeric(x->>'amount_paid') is null or eva_sync.ev_numeric(x->>'amount_remaining') is null or eva_sync.ev_numeric(x->>'amount_paid')<0 or eva_sync.ev_numeric(x->>'amount_remaining')<=0 or abs(eva_sync.ev_numeric(x->>'amount'))<>eva_sync.ev_numeric(x->>'amount_paid')+eva_sync.ev_numeric(x->>'amount_remaining') or (case when base_source='invoices' then eva_sync.ev_numeric(x->>'amount')<=0 else eva_sync.ev_numeric(x->>'amount')>=0 end)) or (select count(distinct x->>'internal_id') from jsonb_array_elements(rows) x)<>n then raise exception 'Documentos inválidos o duplicados'; end if;
 -- Reject older source versions and identity conflicts rather than partially publishing.
 execute format('select count(*) from eva_sync.%I t join jsonb_array_elements($2) x on t.internal_id=x->>''internal_id'' where t.company_id=$1 and (t.payload->>''customer_id'' is distinct from x->>''customer_id'' or eva_sync.ev_modified(t.payload->>''last_modified_at'')>eva_sync.ev_modified(x->>''last_modified_at''))',tbl) into missing using target_company,rows;
 if missing>0 then raise exception 'Captura anterior o identidad diferente: %',missing; end if;
 insert into eva_sync.sync_jobs(company_id,source,mode,status) values(target_company,target_source,'all','succeeded') returning id into j;
 insert into eva_sync.sync_runs(company_id,job_id,source,status,expected_rows,received_rows,finished_at) values(target_company,j,target_source,'validated',n,n,clock_timestamp()) returning id into r;
 -- Raw foreign keys require a run belonging to the original document source.
 insert into eva_sync.sync_jobs(company_id,source,mode,status) values(target_company,base_source,'all','succeeded') returning id into raw_j;
 insert into eva_sync.sync_runs(company_id,job_id,source,status,expected_rows,received_rows,finished_at) values(target_company,raw_j,base_source,'validated',n,n,clock_timestamp()) returning id into raw_r;
 execute format('insert into eva_sync.%I as t(company_id,run_id,payload) select $1,$2,x from jsonb_array_elements($3) x on conflict(company_id,internal_id) do update set payload=excluded.payload,run_id=excluded.run_id,updated_at=clock_timestamp() where t.payload is distinct from excluded.payload',tbl) using target_company,raw_r,rows;
 get diagnostics changed=row_count;
 insert into eva_sync.open_balance_seen select target_company,target_source,x->>'internal_id',r,eva_sync.ev_modified(x->>'last_modified_at'),x->>'amount_paid',x->>'amount_remaining' from jsonb_array_elements(rows) x on conflict(company_id,source,internal_id) do update set last_seen_run=excluded.last_seen_run,modified=excluded.modified,amount_paid=excluded.amount_paid,amount_remaining=excluded.amount_remaining;
 execute format('select count(*) from eva_sync.%I t where t.company_id=$1 and t.payload->>''currency''=''USD'' and eva_sync.ev_numeric(t.payload->>''amount_remaining'')>0 and not exists(select 1 from eva_sync.open_balance_seen s where s.company_id=$1 and s.source=$2 and s.internal_id=t.internal_id and s.last_seen_run=$3)',tbl) into missing using target_company,target_source,r;
 result:=jsonb_build_object('rows',n,'changed',changed,'missing_retained',missing,'completeness_verified',false);
 insert into eva_sync.publication_pilot(company_id,source,run_id,result) values(target_company,target_source,r,result) on conflict(company_id,source) do update set run_id=excluded.run_id,result=excluded.result,published_at=clock_timestamp();
 return result;
end $$;
revoke all on function public.ev_refresh_open_documents(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.ev_refresh_open_documents(uuid,uuid,text,jsonb) to authenticated;
-- Keep the authoritative open balance when an incremental open document has the same modification timestamp.
alter function eva_sync.ev_incremental_load(uuid,text,uuid) rename to ev_incremental_load_before_open_refresh;
create function eva_sync.ev_incremental_load(target_company uuid,target_source text,target_run uuid) returns jsonb language plpgsql set search_path='' as $$
declare result jsonb; tbl text; snapshot_source text; preserved bigint;
begin
 result:=eva_sync.ev_incremental_load_before_open_refresh(target_company,target_source,target_run);
 if target_source not in ('invoices','creditMemos') then return result; end if;
 tbl:=case when target_source='invoices' then 'invoices' else 'credit_memos' end;
 snapshot_source:=case when target_source='invoices' then 'openInvoices' else 'openCreditMemos' end;
 execute format('update eva_sync.%I t set payload=t.payload||jsonb_build_object(''amount_paid'',s.amount_paid,''amount_remaining'',s.amount_remaining),updated_at=clock_timestamp() from eva_sync.open_balance_seen s where t.company_id=$1 and t.run_id=$2 and s.company_id=t.company_id and s.source=$3 and s.internal_id=t.internal_id and exists(select 1 from eva_sync.publication_pilot p where p.company_id=s.company_id and p.source=s.source and p.run_id=s.last_seen_run) and t.payload->>''status''=''Open'' and eva_sync.ev_modified(t.payload->>''last_modified_at'')=s.modified and (t.payload->>''amount_paid'' is distinct from s.amount_paid or t.payload->>''amount_remaining'' is distinct from s.amount_remaining)',tbl) using target_company,target_run,snapshot_source;
 get diagnostics preserved=row_count;
 return result||jsonb_build_object('open_balances_preserved',preserved);
end $$;
revoke all on function eva_sync.ev_incremental_load(uuid,text,uuid) from public,anon,authenticated,service_role;
create view eva_sync.ev_open_document_review as
select t.company_id,'openInvoices'::text source,t.internal_id,t.payload->>'document_number' document_number,t.payload->>'customer_id' customer_id,eva_sync.ev_numeric(t.payload->>'amount_remaining') amount_remaining,p.run_id latest_capture from eva_sync.invoices t join eva_sync.publication_pilot p on p.company_id=t.company_id and p.source='openInvoices' left join eva_sync.open_balance_seen s on s.company_id=t.company_id and s.source=p.source and s.internal_id=t.internal_id where t.payload->>'currency'='USD' and eva_sync.ev_numeric(t.payload->>'amount_remaining')>0 and s.last_seen_run is distinct from p.run_id
union all select t.company_id,'openCreditMemos',t.internal_id,t.payload->>'document_number',t.payload->>'customer_id',eva_sync.ev_numeric(t.payload->>'amount_remaining'),p.run_id from eva_sync.credit_memos t join eva_sync.publication_pilot p on p.company_id=t.company_id and p.source='openCreditMemos' left join eva_sync.open_balance_seen s on s.company_id=t.company_id and s.source=p.source and s.internal_id=t.internal_id where t.payload->>'currency'='USD' and eva_sync.ev_numeric(t.payload->>'amount_remaining')>0 and s.last_seen_run is distinct from p.run_id;
revoke all on eva_sync.ev_open_document_review from public,anon,authenticated;
notify pgrst,'reload schema';
commit;
