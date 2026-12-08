begin;
-- Keep prior validated runs and their staging rows; only one running run per source.
drop index eva_sync.ev_one_active_run;
create unique index ev_one_active_run on eva_sync.sync_runs(company_id,source) where status='running';
alter table eva_sync.sync_runs add column stage_manifest text check(stage_manifest ~ '^[0-9a-f]{64}$');
revoke execute on function public.ev_stage_import(uuid,text,text,jsonb) from authenticated;
create function public.ev_stage_begin(target_company uuid,target_source text,target_mode text,total_rows integer,manifest text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s eva_sync.sync_sources%rowtype; r uuid; j uuid; prior eva_sync.sync_runs%rowtype;
begin
 perform public.ev_stage_authorize(target_company);
 select * into strict s from eva_sync.sync_sources where source=target_source;
 if target_mode is distinct from (case when s.snapshot then 'all' else 'today' end) or total_rows is null or total_rows not between 1 and 30000 or manifest is null or manifest !~ '^[0-9a-f]{64}$' then raise exception 'Solicitud inválida'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target_company::text||':'||target_source,0));
 select * into prior from eva_sync.sync_runs where company_id=target_company and source=target_source and status='running';
 if found then
  if prior.stage_manifest=manifest and prior.expected_rows=total_rows then return jsonb_build_object('run_id',prior.id); end if;
  -- Preserve interrupted data for audit; never publish it.
  update eva_sync.sync_runs set status='cancelled',finished_at=now() where company_id=target_company and id=prior.id;
  update eva_sync.sync_jobs set status='cancelled' where company_id=target_company and id=prior.job_id;
 end if;
 select id into r from eva_sync.sync_runs where company_id=target_company and source=target_source and status='validated' and stage_manifest=manifest and expected_rows=total_rows order by started_at desc limit 1;
 if found then return jsonb_build_object('run_id',r); end if;
 insert into eva_sync.sync_jobs(company_id,source,mode,status) values(target_company,target_source,target_mode,'running') returning id into j;
 insert into eva_sync.sync_runs(company_id,job_id,source,expected_rows,received_rows,stage_manifest) values(target_company,j,target_source,total_rows,0,manifest) returning id into r;
 return jsonb_build_object('run_id',r);
end $$;
create function public.ev_stage_batch(target_company uuid,target_run uuid,batch_index integer,input_rows jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r eva_sync.sync_runs%rowtype; s eva_sync.sync_sources%rowtype; target_source text; n integer; digest text; existing eva_sync.sync_batches%rowtype; actual bigint;
begin
 perform public.ev_stage_authorize(target_company);
 select * into strict r from eva_sync.sync_runs where company_id=target_company and id=target_run for update;
 target_source:=r.source;
 select * into strict s from eva_sync.sync_sources where source=target_source;
 if r.status not in ('running','validated') or r.stage_manifest is null or batch_index is null or batch_index<0 or batch_index>=ceil(r.expected_rows/500.0) then raise exception 'Lote inválido'; end if;
 if jsonb_typeof(input_rows) is distinct from 'array' or pg_column_size(input_rows)> 8*1024*1024 then raise exception 'Carga inválida'; end if;
 n:=jsonb_array_length(input_rows);
 if n<>least(500,r.expected_rows-batch_index*500) then raise exception 'Cantidad de lote inválida'; end if;
 digest:=encode(sha256(convert_to(input_rows::text,'UTF8')),'hex');
 select * into existing from eva_sync.sync_batches where company_id=target_company and run_id=target_run and batch_no=batch_index;
 if found then
  if existing.payload_sha256<>digest or existing.row_count<>n then raise exception 'Contenido del lote cambió'; end if;
  return jsonb_build_object('rows',n,'reused',true);
 end if;
 if r.status<>'running' then raise exception 'Ejecución cerrada'; end if;
 if exists(select 1 from jsonb_array_elements(input_rows) x where jsonb_typeof(x)<>'object') then raise exception 'Fila inválida'; end if;
 if exists(select 1 from jsonb_array_elements(input_rows) x where not (x ?& s.expected_headers)
 or exists(select 1 from jsonb_each(x) e where jsonb_typeof(e.value)<>'string' or (not(e.key=any(s.expected_headers)) and not(target_source='salesDetails' and e.key='rate')))
 or (target_source='salesDetails' and x?'rate' and btrim(x->>'rate') is distinct from btrim(x->>'unit_price'))
 or exists(select 1 from unnest(s.key_fields) k where coalesce(btrim(x->>k),'')='' and not(target_source='inventory' and k='location_id') and not(target_source='paymentApplications' and k in ('applied_transaction_id','applied_link_type')))) then raise exception 'Esquema o clave inválida'; end if;

 insert into eva_sync.sync_batches values(target_company,target_run,batch_index,n,digest);
 insert into eva_sync.staging_rows(company_id,run_id,batch_no,row_key,payload)
 select target_company,target_run,batch_index,(select jsonb_agg(coalesce(btrim(x->>k),'') order by ord) from unnest(s.key_fields) with ordinality as keys(k,ord)),x from jsonb_array_elements(input_rows) x;
 get diagnostics actual=row_count;
 if actual<>n then raise exception 'Conteo inconsistente'; end if;
 update eva_sync.sync_runs set received_rows=received_rows+n where company_id=target_company and id=target_run;
 return jsonb_build_object('rows',n,'reused',false);
end $$;
create function public.ev_stage_finish(target_company uuid,target_run uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r eva_sync.sync_runs%rowtype; actual bigint; batches bigint; summed bigint;
begin
 perform public.ev_stage_authorize(target_company);
 select * into strict r from eva_sync.sync_runs where company_id=target_company and id=target_run for update;
 if r.status not in ('running','validated') or r.stage_manifest is null then raise exception 'Ejecución cerrada'; end if;
 select count(*) into actual from eva_sync.staging_rows where company_id=target_company and run_id=target_run;
 select count(*),coalesce(sum(row_count),0) into batches,summed from eva_sync.sync_batches where company_id=target_company and run_id=target_run;
 if actual<>r.expected_rows or r.received_rows<>actual or summed<>actual or batches<>ceil(actual/500.0) then raise exception 'Importación incompleta'; end if;
 if r.status='running' then
 update eva_sync.sync_runs set status='validated',finished_at=now() where company_id=target_company and id=target_run;
 update eva_sync.sync_jobs set status='succeeded' where company_id=target_company and id=r.job_id;
 end if;
 return jsonb_build_object('run_id',target_run,'rows',actual,'reused',r.status='validated','published',false);
end $$;
revoke all on function public.ev_stage_begin(uuid,text,text,integer,text),public.ev_stage_batch(uuid,uuid,integer,jsonb),public.ev_stage_finish(uuid,uuid) from public,anon,authenticated;
grant execute on function public.ev_stage_begin(uuid,text,text,integer,text),public.ev_stage_batch(uuid,uuid,integer,jsonb),public.ev_stage_finish(uuid,uuid) to authenticated;
commit;
