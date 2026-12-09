begin;
update eva_sync.sync_sources set search_id=2889,expected_headers=array['payment_id','payment_number','customer_name','customer_id','amount','applied_amount','unapplied_amount','payment_date','last_modified_at','line_unique_key','memo','transaction_type'] where source='unappliedPayments';
create function public.ev_replace_unapplied_v2(target_company uuid,holder uuid,rows jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare n integer; j uuid; r uuid; result jsonb;
begin
 perform public.ev_stage_authorize(target_company);
 perform 1 from eva_sync.scheduler_pilot where company_id=target_company and lease_id=holder and expires_at>clock_timestamp() for update;
 if not found then raise exception 'Turno vencido'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target_company::text||':unappliedPayments',0));
 if jsonb_typeof(rows) is distinct from 'array' then raise exception 'Snapshot inválido'; end if;
 n:=jsonb_array_length(rows);
 if n not between 1 and 30000 then raise exception 'Snapshot vacío o excesivo: requiere revisión manual'; end if;
 if exists(select 1 from jsonb_array_elements(rows) x where x->>'transaction_type' is distinct from 'Payment' or coalesce(x->>'line_unique_key','') !~ '^[1-9][0-9]*$' or coalesce((x->>'amount')::numeric,0) >= 0 or -(x->>'amount')::numeric is distinct from (x->>'payment_total')::numeric or coalesce(x->>'payment_id','') !~ '^[1-9][0-9]*$' or coalesce(x->>'customer_id','') !~ '^[1-9][0-9]*$' or coalesce(x->>'payment_number','')='' or coalesce((x->>'unapplied_amount')::numeric,0)<=0 or (x->>'payment_total')::numeric is null or (x->>'applied_amount')::numeric is null or (x->>'applied_amount')::numeric<0 or (x->>'payment_total')::numeric-(x->>'applied_amount')::numeric<>(x->>'unapplied_amount')::numeric) or (select count(distinct x->>'payment_id') from jsonb_array_elements(rows) x)<>n then raise exception 'Pagos inválidos o duplicados'; end if;
 -- Provisional capture: preserve missing rows until completeness can be independently certified.
 insert into eva_sync.sync_jobs(company_id,source,mode,status) values(target_company,'unappliedPayments','all','succeeded') returning id into j;
 insert into eva_sync.sync_runs(company_id,job_id,source,status,expected_rows,received_rows,finished_at) values(target_company,j,'unappliedPayments','validated',n,n,clock_timestamp()) returning id into r;
 insert into eva_sync.unapplied_payments(company_id,payment_id,customer_id,payload,last_seen_run) select target_company,x->>'payment_id',x->>'customer_id',x,r from jsonb_array_elements(rows) x on conflict(company_id,payment_id) do update set customer_id=excluded.customer_id,payload=excluded.payload,active=true,last_seen_run=excluded.last_seen_run,updated_at=now();
 result:=jsonb_build_object('rows',n,'completeness_verified',false,'missing_retained',(select count(*) from eva_sync.unapplied_payments p where p.company_id=target_company and p.active and not exists(select 1 from jsonb_array_elements(rows) x where x->>'payment_id'=p.payment_id)));
 insert into eva_sync.publication_pilot(company_id,source,run_id,result) values(target_company,'unappliedPayments',r,result) on conflict(company_id,source) do update set run_id=excluded.run_id,result=excluded.result,published_at=clock_timestamp();
 return result;
end $$;
revoke all on function public.ev_replace_unapplied_v2(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.ev_replace_unapplied_v2(uuid,uuid,jsonb) to authenticated;
revoke execute on function public.ev_replace_unapplied(uuid,uuid,jsonb) from authenticated;
notify pgrst,'reload schema';
commit;
