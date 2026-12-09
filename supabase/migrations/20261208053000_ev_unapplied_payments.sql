begin;
create or replace function public.ev_open_financial_publish(target_company uuid,target_source text,target_run uuid,holder uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 perform public.ev_stage_authorize(target_company);
 if target_source not in ('invoices','creditMemos') then raise exception 'Fuente inválida'; end if;
 perform 1 from eva_sync.scheduler_pilot where company_id=target_company and lease_id=holder and expires_at>clock_timestamp() for update;
 if not found then raise exception 'Turno vencido'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target_company::text||':'||target_source,0));
 if not exists(select 1 from eva_sync.sync_runs r join eva_sync.sync_jobs j on j.company_id=r.company_id and j.id=r.job_id where r.company_id=target_company and r.id=target_run and r.source=target_source and j.mode='all' and r.status='validated') then raise exception 'Captura no validada'; end if;
 result:=public.ev_publish_pilot(target_company,target_source,target_run,holder);
 return result;
end $$;

insert into eva_sync.sync_sources values ('unappliedPayments',2886,'unapplied_payments',array['payment_id'],array['payment_id','payment_number','customer_name','customer_id','payment_total','applied_amount','unapplied_amount','payment_date','last_modified_at'],true,5);
create table eva_sync.unapplied_payments(company_id uuid not null references public.companies(id),payment_id text not null,customer_id text not null,payload jsonb not null,active boolean not null default true, last_seen_run uuid,updated_at timestamptz not null default now(),primary key(company_id,payment_id));
create index on eva_sync.unapplied_payments(company_id,customer_id) where active;
alter table eva_sync.unapplied_payments enable row level security;
revoke all on eva_sync.unapplied_payments from public,anon,authenticated;
create function public.ev_replace_unapplied(target_company uuid,holder uuid,rows jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare n integer; j uuid; r uuid; result jsonb;
begin
 perform public.ev_stage_authorize(target_company);
 perform 1 from eva_sync.scheduler_pilot where company_id=target_company and lease_id=holder and expires_at>clock_timestamp() for update;
 if not found then raise exception 'Turno vencido'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target_company::text||':unappliedPayments',0));
 if jsonb_typeof(rows) is distinct from 'array' then raise exception 'Snapshot inválido'; end if;
 n:=jsonb_array_length(rows);
 if n not between 1 and 30000 then raise exception 'Snapshot vacío o excesivo: requiere revisión manual'; end if;
 if exists(select 1 from jsonb_array_elements(rows) x where coalesce(x->>'payment_id','') !~ '^[1-9][0-9]*$' or coalesce(x->>'customer_id','') !~ '^[1-9][0-9]*$' or coalesce(x->>'payment_number','')='' or coalesce((x->>'unapplied_amount')::numeric,0)<=0 or (x->>'payment_total')::numeric is null or (x->>'applied_amount')::numeric is null or (x->>'applied_amount')::numeric<0 or (x->>'payment_total')::numeric-(x->>'applied_amount')::numeric<>(x->>'unapplied_amount')::numeric) or (select count(distinct x->>'payment_id') from jsonb_array_elements(rows) x)<>n then raise exception 'Pagos inválidos o duplicados'; end if;
 -- Provisional capture: preserve missing rows until completeness can be independently certified.
 insert into eva_sync.sync_jobs(company_id,source,mode,status) values(target_company,'unappliedPayments','all','succeeded') returning id into j;
 insert into eva_sync.sync_runs(company_id,job_id,source,status,expected_rows,received_rows,finished_at) values(target_company,j,'unappliedPayments','validated',n,n,clock_timestamp()) returning id into r;
 insert into eva_sync.unapplied_payments(company_id,payment_id,customer_id,payload,last_seen_run) select target_company,x->>'payment_id',x->>'customer_id',x,r from jsonb_array_elements(rows) x on conflict(company_id,payment_id) do update set customer_id=excluded.customer_id,payload=excluded.payload,active=true,last_seen_run=excluded.last_seen_run,updated_at=now();
 result:=jsonb_build_object('rows',n,'completeness_verified',false,'missing_retained',(select count(*) from eva_sync.unapplied_payments p where p.company_id=target_company and p.active and not exists(select 1 from jsonb_array_elements(rows) x where x->>'payment_id'=p.payment_id)));
 insert into eva_sync.publication_pilot(company_id,source,run_id,result) values(target_company,'unappliedPayments',r,result) on conflict(company_id,source) do update set run_id=excluded.run_id,result=excluded.result,published_at=clock_timestamp();
 return result;
end $$;
-- Preserve existing finance authorization and legacy behavior.
alter function public.load_customer_financial_summary(uuid,text) rename to load_customer_financial_summary_pre2886;
revoke all on function public.load_customer_financial_summary_pre2886(uuid,text) from public,anon,authenticated;
create function public.load_customer_financial_summary(target_company uuid,target_customer text) returns table(kind text,documents jsonb,queried_at timestamptz) language plpgsql stable security definer set search_path='' as $$
begin
 if not coalesce(private.customer_quick_financial_access(target_company,target_customer),false) then return; end if;
 return query select * from public.load_customer_financial_summary_pre2886(target_company,target_customer);
 return query select 'unappliedPayments'::text,coalesce((select jsonb_agg(jsonb_build_object('number',p.payload->>'payment_number','id',p.payment_id,'cents',-round((p.payload->>'unapplied_amount')::numeric*100)::bigint)) from eva_sync.unapplied_payments p where p.company_id=target_company and p.customer_id=target_customer and p.active and p.last_seen_run=s.run_id),'[]'::jsonb),s.published_at from eva_sync.publication_pilot s where s.company_id=target_company and s.source='unappliedPayments';
end $$;
create function public.ev_customer_reconciliation(target_company uuid,target_customer text) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare official numeric; calculated numeric; kinds integer;
begin
 if not coalesce(private.customer_quick_financial_access(target_company,target_customer),false) then return null; end if;
 select eva_sync.ev_numeric(payload->>'balance') into official from eva_sync.customer_balances where company_id=target_company and customer_id=target_customer;
 select count(distinct s.kind),coalesce(sum((d.value->>'cents')::numeric),0)/100 into kinds,calculated from public.load_customer_financial_summary(target_company,target_customer) s left join lateral jsonb_array_elements(s.documents) d on true;
 if kinds<>3 then calculated:=null; end if;
 return jsonb_build_object('official',official,'calculated',calculated,'difference',official-calculated);
end $$;
revoke all on function public.ev_replace_unapplied(uuid,uuid,jsonb),public.load_customer_financial_summary(uuid,text),public.ev_customer_reconciliation(uuid,text) from public,anon,authenticated;
grant execute on function public.ev_replace_unapplied(uuid,uuid,jsonb),public.load_customer_financial_summary(uuid,text),public.ev_customer_reconciliation(uuid,text) to authenticated;
notify pgrst,'reload schema';
commit;
