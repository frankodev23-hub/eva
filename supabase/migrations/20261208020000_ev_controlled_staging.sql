begin;
create function public.ev_stage_authorize(target_company uuid) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not coalesce(private.can_sync_eva_netsuite(target_company),false)
 or not exists(select 1 from public.companies c where c.id=target_company and c.netsuite_account='5616726' and lower(btrim(c.name))='cad import inc') then
 raise exception using errcode='42501', message='Sin permiso para importar EV.';
 end if;
 return true;
end $$;
create function public.ev_stage_import(target_company uuid,target_source text,target_mode text,input_rows jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s eva_sync.sync_sources%rowtype; n integer; j uuid; r uuid; old_run uuid; old_job uuid; digest text; existing_digest text; actual bigint;
begin
 perform public.ev_stage_authorize(target_company);
 select * into strict s from eva_sync.sync_sources where source=target_source;
 if target_mode is distinct from (case when s.snapshot then 'all' else 'today' end) then raise exception 'Modo inválido'; end if;
 if jsonb_typeof(input_rows) is distinct from 'array' or pg_column_size(input_rows)> 32*1024*1024 then raise exception 'Carga inválida'; end if;
 n:=jsonb_array_length(input_rows);
 if n not between 1 and 30000 then raise exception 'Cantidad inválida'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target_company::text||':'||target_source,0));
 if exists(select 1 from jsonb_array_elements(input_rows) x where jsonb_typeof(x)<>'object') then raise exception 'Fila inválida'; end if;
 if exists(select 1 from jsonb_array_elements(input_rows) x where not (x ?& s.expected_headers)
 or exists(select 1 from jsonb_each(x) e where jsonb_typeof(e.value)<>'string' or (not(e.key=any(s.expected_headers)) and not(target_source='salesDetails' and e.key='rate')))
 or (target_source='salesDetails' and x?'rate' and btrim(x->>'rate') is distinct from btrim(x->>'unit_price'))
 or exists(select 1 from unnest(s.key_fields) k where coalesce(btrim(x->>k),'')='' and not(target_source='inventory' and k='location_id') and not(target_source='paymentApplications' and k in ('applied_transaction_id','applied_link_type')))) then raise exception 'Esquema o clave inválida'; end if;
 digest:=encode(sha256(convert_to(input_rows::text,'UTF8')),'hex');
 select id,job_id into old_run,old_job from eva_sync.sync_runs where company_id=target_company and source=target_source and status in ('running','validated') for update;
 if old_run is not null then
  select payload_sha256 into existing_digest from eva_sync.sync_batches where company_id=target_company and run_id=old_run and batch_no=0;
  if existing_digest=digest and exists(select 1 from eva_sync.sync_runs where company_id=target_company and id=old_run and status='validated') then
   select count(*) into actual from eva_sync.staging_rows where company_id=target_company and run_id=old_run;
   if actual=n then return jsonb_build_object('run_id',old_run,'rows',actual,'reused',true,'published',false); end if;
  end if;
  if exists(select 1 from eva_sync.sync_runs where company_id=target_company and id=old_run and status='running') then raise exception 'Otra importación activa'; end if;
  delete from eva_sync.staging_rows where company_id=target_company and run_id=old_run;
  update eva_sync.sync_runs set status='cancelled',finished_at=now() where company_id=target_company and id=old_run;
  update eva_sync.sync_jobs set status='cancelled' where company_id=target_company and id=old_job;
 end if;
 insert into eva_sync.sync_jobs(company_id,source,mode,status) values(target_company,target_source,target_mode,'running') returning id into j;
 insert into eva_sync.sync_runs(company_id,job_id,source,expected_rows,received_rows) values(target_company,j,target_source,n,n) returning id into r;
 insert into eva_sync.sync_batches values(target_company,r,0,n,digest);
 insert into eva_sync.staging_rows(company_id,run_id,batch_no,row_key,payload)
 select target_company,r,0,(select jsonb_agg(coalesce(btrim(x->>k),'') order by ord) from unnest(s.key_fields) with ordinality as keys(k,ord)),x from jsonb_array_elements(input_rows) x;
 get diagnostics actual=row_count;
 if actual<>n then raise exception 'Conteo inconsistente'; end if;
 update eva_sync.sync_runs set status='validated',finished_at=now() where company_id=target_company and id=r;
 update eva_sync.sync_jobs set status='succeeded' where company_id=target_company and id=j;
 return jsonb_build_object('run_id',r,'rows',actual,'reused',false,'published',false);
end $$;
revoke all on function public.ev_stage_authorize(uuid),public.ev_stage_import(uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.ev_stage_authorize(uuid),public.ev_stage_import(uuid,text,text,jsonb) to authenticated;
commit;
