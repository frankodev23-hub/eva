begin;
set local lock_timeout='2s';

create table private.eva_open_cert_schedule (
 company_id uuid primary key, last_attempt timestamptz, forced boolean not null default false
);
create table private.eva_open_cert_attempts (
 company_id uuid not null, id uuid not null default gen_random_uuid(), holder uuid not null,
 started_at timestamptz not null default clock_timestamp(), finished_at timestamptz,
 run_id uuid, published_at timestamptz, evidence jsonb, reasons text[] not null default '{}', documents integer,
 certified_at timestamptz, attestation jsonb,
 primary key(company_id,id)
);
create index eva_open_cert_attempts_timeline on private.eva_open_cert_attempts(company_id,started_at desc);
create unique index eva_open_cert_run_once on private.eva_open_cert_attempts(company_id,run_id) where run_id is not null;
create table private.eva_open_cert_score_snapshots (
 company_id uuid not null, customer_id text not null, run_id uuid not null, policy_version integer not null,
 evaluated_at timestamptz not null, reliability text not null check(reliability='certified'), metrics jsonb not null,
 primary key(company_id,customer_id,run_id,policy_version)
);
alter table private.eva_open_cert_schedule enable row level security;
alter table private.eva_open_cert_attempts enable row level security;
alter table private.eva_open_cert_score_snapshots enable row level security;
revoke all on private.eva_open_cert_schedule,private.eva_open_cert_attempts,private.eva_open_cert_score_snapshots from public,anon,authenticated,service_role;

create function private.eva_open_cert_cad(c uuid)
returns boolean language sql stable set search_path='' as $$
 select c='32a84624-e9e4-45da-af42-e9446f8f45a9'::uuid and exists(
  select from public.companies x where x.id=c and x.netsuite_account='5616726')
$$;

create function private.eva_open_cert_lease(c uuid,h uuid)
returns boolean language sql volatile set search_path='' as $$
 select private.eva_open_cert_cad(c) and exists(
  select from eva_sync.scheduler_pilot p where p.company_id=c and p.lease_id=h and p.expires_at>clock_timestamp())
$$;

create function public.eva_open_cert_claim(c uuid,h uuid)
returns uuid language plpgsql security definer set search_path='' set lock_timeout='1s' as $$
declare claimed uuid;
begin
 perform public.ev_stage_authorize(c);
 if not private.eva_open_cert_lease(c,h) then return null; end if;
 insert into private.eva_open_cert_schedule(company_id) values(c) on conflict do nothing;
 update private.eva_open_cert_schedule set last_attempt=clock_timestamp(),forced=false
  where company_id=c and (forced or last_attempt is null or last_attempt<=now()-interval '60 minutes');
 if not found then return null; end if;
 insert into private.eva_open_cert_attempts(company_id,holder) values(c,h) returning id into claimed;
 return claimed;
end $$;

-- Publish and bind the exact capture in one transaction; compatibility with ordinary publication is unchanged.
create function public.eva_open_cert_publish(c uuid,h uuid,attempt uuid,rows jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 perform public.ev_stage_authorize(c);
 if not private.eva_open_cert_lease(c,h) then raise insufficient_privilege; end if;
 perform 1 from private.eva_open_cert_attempts a where (a.company_id,a.id,a.holder)=(c,attempt,h)
   and a.run_id is null and a.finished_at is null for update;
 if not found then raise invalid_parameter_value; end if;
 result:=public.ev_refresh_open_documents(c,h,'openInvoices',rows);
 update private.eva_open_cert_attempts a set run_id=p.run_id,published_at=p.published_at
 from eva_sync.publication_pilot p where (p.company_id,p.source)=(c,'openInvoices') and (a.company_id,a.id)=(c,attempt);
 if not found then raise invalid_parameter_value; end if;
 return result;
end $$;
revoke all on function public.eva_open_cert_publish(uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.eva_open_cert_publish(uuid,uuid,uuid,jsonb) to authenticated;

create function private.eva_open_cert_rows(c uuid,r uuid)
returns table(id text,loc text,currency text,original numeric,paid numeric,remaining numeric,modified text,customer text,due text,issued text)
language sql stable set search_path='' as $$
 select i.internal_id,i.payload->>'location_id',i.payload->>'currency',
  eva_sync.ev_numeric(i.payload->>'amount')*100,eva_sync.ev_numeric(i.payload->>'amount_paid')*100,
  eva_sync.ev_numeric(i.payload->>'amount_remaining')*100,i.payload->>'last_modified_at',
  i.payload->>'customer_id',coalesce(i.payload->>'due_date',''),coalesce(i.payload->>'transaction_date','')
 from eva_sync.open_balance_seen s join eva_sync.invoices i using(company_id,internal_id)
 where (s.company_id,s.source,s.last_seen_run)=(c,'openInvoices',r)
$$;

create function public.eva_open_cert_submit(c uuid,h uuid,attempt uuid,manifests jsonb)
returns text[] language plpgsql security definer set search_path='' set statement_timeout='5s' as $$
declare capture record; a private.eva_open_cert_attempts%rowtype;
 first_rows jsonb:=manifests#>'{1,documents}'; second_rows jsonb:=manifests#>'{2,documents}';
 before_control jsonb:=manifests#>'{0,control}'; after_control jsonb:=manifests#>'{3,control}';
 problems text[]:='{}'; n integer; matched integer; controls_ok boolean;
begin
 perform public.ev_stage_authorize(c);
 if not private.eva_open_cert_lease(c,h) then raise exception using errcode='42501',message='Turno de certificación no autorizado.'; end if;
 select * into strict a from private.eva_open_cert_attempts x where (x.company_id,x.id,x.holder)=(c,attempt,h) for update;
 if a.finished_at is not null then return a.reasons;end if;
 if jsonb_typeof(manifests) is distinct from 'array' or jsonb_array_length(manifests)<>4 or pg_column_size(manifests)>3000000 then
   raise exception using errcode='22023',message='Manifiestos inválidos.';end if;
 select p.* into strict capture from eva_sync.publication_pilot p where p.company_id=c and p.source='openInvoices'
 and (p.run_id,p.published_at)=(a.run_id,a.published_at) for update;
 if capture.published_at<a.started_at then raise exception 'La corrida no pertenece al turno.';end if;
 select count(*) into n from private.eva_open_cert_rows(c,capture.run_id);
 if manifests#>>'{0,report}' is distinct from '2894' or manifests#>>'{1,report}' is distinct from '2883'
 or manifests#>>'{2,report}' is distinct from '2883' or manifests#>>'{3,report}' is distinct from '2894'
 or exists(select from jsonb_array_elements(manifests) v where coalesce(v->>'hash','') !~ '^[a-f0-9]{64}$')
 or jsonb_typeof(first_rows) is distinct from 'array' or jsonb_typeof(second_rows) is distinct from 'array'
 or before_control is null or after_control is null then
   problems:=array_append(problems,'missing_capture');
 else
   if first_rows is distinct from second_rows then problems:=array_append(problems,'captures_differ');end if;
   if manifests#>>'{1,total}' is distinct from n::text or manifests#>>'{2,total}' is distinct from n::text then
     problems:=array_append(problems,'source_total_unverified');end if;
   if before_control is distinct from after_control then problems:=array_append(problems,'control_changed');end if;
   select count(distinct x.id) into matched from private.eva_open_cert_rows(c,capture.run_id) x
   join jsonb_array_elements(first_rows) j on j->>0=x.id and j->>1=x.loc and j->>2=x.currency
      and j->>3=x.original::bigint::text and j->>4=x.paid::bigint::text and j->>5=x.remaining::bigint::text
      and j->>6=x.modified and j->>7=x.customer and j->>8=x.due and j->>9=x.issued
   where x.loc ~ '^[1-9][0-9]*$' and x.customer ~ '^[1-9][0-9]*$' and currency='USD' and original>0 and paid>=0 and remaining>0 and original-paid=remaining
     and original=trunc(original) and paid=trunc(paid) and remaining=trunc(remaining);
   if n=0 or matched<>n or jsonb_array_length(first_rows)<>n then problems:=array_append(problems,'published_rows_differ');end if;
   with actual as (
     select loc,count(*) n,sum(original)::bigint::text orig,sum(paid)::bigint::text paid,sum(remaining)::bigint::text rem,
       max(to_timestamp(modified,'MM/DD/YYYY HH12:MI AM')) latest
     from private.eva_open_cert_rows(c,capture.run_id) group by loc
   ), supplied as (select key,value from jsonb_each(coalesce(before_control->'locations','{}'::jsonb)))
   select not exists(select from actual totals full join supplied s on totals.loc=s.key
     where s.key is null or totals.loc is null or totals.n::text is distinct from s.value->>'count'
        or totals.orig is distinct from s.value->>'original' or totals.paid is distinct from s.value->>'paid' or totals.rem is distinct from s.value->>'remaining'
        or totals.latest is distinct from to_timestamp(nullif(s.value->>'modified',''),'MM/DD/YYYY HH12:MI AM'))
     and before_control#>>'{total,count}'=n::text
     and before_control#>>'{total,original}'=(select sum(orig::numeric)::text from actual)
     and before_control#>>'{total,paid}'=(select sum(paid::numeric)::text from actual)
     and before_control#>>'{total,remaining}'=(select sum(rem::numeric)::text from actual) into controls_ok;
   if controls_ok is not true then problems:=array_append(problems,'location_totals_differ');end if;
 end if;
 if capture.result->>'missing_retained' is distinct from '0' then problems:=array_append(problems,'unresolved_missing_documents');end if;
 problems:=array_append(problems,'independent_attestation_pending');
 update private.eva_open_cert_attempts x set finished_at=clock_timestamp(),run_id=capture.run_id,published_at=capture.published_at,
   evidence=manifests,reasons=problems,documents=n where (x.company_id,x.id)=(c,attempt);
 return problems;
end $$;

-- This endpoint belongs to a trusted attestor, never to the extension or browser.
create function public.eva_open_cert_attest(c uuid,attempt uuid,proof jsonb)
returns boolean language plpgsql security definer set search_path='' set statement_timeout='5s' as $$
declare a private.eva_open_cert_attempts%rowtype; capture record; current_rows jsonb; observed_rows jsonb;
begin
 if not private.eva_open_cert_cad(c) then return false;end if;
 if not pg_try_advisory_xact_lock(hashtextextended(c::text||':invoices',0)) then return false;end if;
 select * into strict a from private.eva_open_cert_attempts x where (x.company_id,x.id)=(c,attempt) for update;
 if a.certified_at is not null then return true;end if;
 if a.reasons is distinct from array['independent_attestation_pending'] or a.finished_at<now()-interval '15 minutes'
   or proof->>'currency' is distinct from 'USD'
   or proof->'base_fields' is distinct from '["amount","amount_paid","amount_remaining"]'::jsonb
   or proof->>'run_id' is distinct from a.run_id::text
   or proof->'hashes' is distinct from (select jsonb_agg(v->'hash' order by position) from jsonb_array_elements(a.evidence) with ordinality e(v,position))
   or nullif(proof->>'source_reference','') is null or nullif(proof->>'scope_reference','') is null
   or nullif(proof->>'cutoff_reference','') is null
   or proof->'independent_control' is distinct from a.evidence#>'{0,control}'
   or (proof->>'source_cutoff')::timestamptz is null
   or (proof->>'source_cutoff')::timestamptz not between a.started_at and a.finished_at
   or octet_length(proof::text)>65536 then return false;end if;
 select p.* into capture from eva_sync.publication_pilot p
 where p.company_id=c and p.source='openInvoices' and p.run_id=a.run_id for update;
 if not found or capture.result->>'missing_retained' is distinct from '0' then return false;end if;
 select jsonb_object_agg(id,jsonb_build_array(loc,currency,original::bigint::text,paid::bigint::text,remaining::bigint::text,modified,customer,due,issued))
  into current_rows from private.eva_open_cert_rows(c,a.run_id);
 select jsonb_object_agg(v->>0,v-0) into observed_rows from jsonb_array_elements(a.evidence#>'{1,documents}') v;
 if current_rows is null or current_rows is distinct from observed_rows then return false;end if;
 update eva_sync.publication_pilot p set result=p.result||jsonb_build_object('completeness_verified',true,'certificate',attempt)
   where p.company_id=c and p.source='openInvoices' and p.run_id=a.run_id;
 update private.eva_open_cert_attempts x set certified_at=clock_timestamp(),attestation=proof,reasons='{}'
   where (x.company_id,x.id)=(c,attempt);
 insert into private.eva_score_queue(company_id,customer_id) select c,x.internal_id from public.customers x
  where x.company_id=c on conflict do nothing;
 return true;
end $$;

create function public.eva_open_cert_score_step(c uuid,h uuid)
returns integer language plpgsql security definer set search_path='' as $$
declare capture record; processed integer; began timestamptz:=transaction_timestamp();
begin
 perform public.ev_stage_authorize(c);
 if not private.eva_open_cert_lease(c,h) or not pg_try_advisory_xact_lock(hashtextextended(c::text||':invoices',0)) then return 0;end if;
 select p.run_id,p.published_at into capture from eva_sync.publication_pilot p
 join private.eva_open_cert_attempts a on (a.company_id,a.run_id)=(p.company_id,p.run_id)
 where p.company_id=c and p.source='openInvoices' and a.certified_at is not null
   and p.result->>'certificate'=a.id::text and p.result->>'completeness_verified'='true'
 for share of p;
 if not found then return 0;end if;
 processed:=public.eva_score_process(c,50);
 if processed>0 then
   insert into private.eva_open_cert_score_snapshots(company_id,customer_id,run_id,policy_version,evaluated_at,reliability,metrics)
   select x.company_id,x.customer_id,capture.run_id,x.policy_version,x.evaluated_at,'certified',x.metrics
   from private.eva_score_current x where x.company_id=c and x.evaluated_at>=began
   and (x.metrics->>'capture_at')::timestamptz=capture.published_at and x.metrics->>'score' is not null
   on conflict do nothing;
 end if;
 return processed;
end $$;

create function public.eva_open_cert_attestation_queue()
returns table(company_id uuid,attempt_id uuid,run_id uuid,started_at timestamptz,finished_at timestamptz,hashes jsonb)
language sql stable security definer set search_path='' as $$
 select a.company_id,a.id,a.run_id,a.started_at,a.finished_at,
  (select jsonb_agg(v->'hash' order by position) from jsonb_array_elements(a.evidence) with ordinality e(v,position))
 from private.eva_open_cert_attempts a
 join eva_sync.publication_pilot p on (p.company_id,p.run_id)=(a.company_id,a.run_id) and p.source='openInvoices'
 where a.reasons=array['independent_attestation_pending'] and a.finished_at>=now()-interval '15 minutes'
 order by a.finished_at limit 10
$$;

create function public.eva_open_cert_status(c uuid,request_now boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare last_run record; next_run timestamptz;
begin
 if not private.eva_open_cert_cad(c) or not coalesce(public.eva_admin_can_view_sync(c),false) then
  raise exception using errcode='42501',message='Acceso administrativo requerido.';end if;
 if request_now then
  insert into private.eva_open_cert_schedule(company_id,forced) values(c,true)
  on conflict(company_id) do update set forced=true;
 end if;
 select case when forced then now() else last_attempt+interval '60 minutes' end into next_run
 from private.eva_open_cert_schedule where company_id=c;
 select started_at,finished_at,documents,reasons,certified_at,
   case when certified_at is not null then 'certified'
     when finished_at is not null and reasons=array['independent_attestation_pending'] then 'reconciled'
     else 'provisional' end as reliability into last_run
 from private.eva_open_cert_attempts where company_id=c order by started_at desc limit 1;
 return jsonb_build_object('last',to_jsonb(last_run),'next',next_run,
  'last_certified',(select max(certified_at) from private.eva_open_cert_attempts where company_id=c),
  'evaluable',(select count(*) from private.eva_score_current where company_id=c and metrics->>'score' is not null));
end $$;

revoke all on function private.eva_open_cert_cad(uuid),private.eva_open_cert_lease(uuid,uuid),private.eva_open_cert_rows(uuid,uuid),
 public.eva_open_cert_claim(uuid,uuid),public.eva_open_cert_submit(uuid,uuid,uuid,jsonb),public.eva_open_cert_attest(uuid,uuid,jsonb),
 public.eva_open_cert_score_step(uuid,uuid),public.eva_open_cert_status(uuid,boolean),
 public.eva_open_cert_attestation_queue() from public,anon,authenticated,service_role;
grant execute on function public.eva_open_cert_claim(uuid,uuid),public.eva_open_cert_submit(uuid,uuid,uuid,jsonb),
 public.eva_open_cert_score_step(uuid,uuid),public.eva_open_cert_status(uuid,boolean) to authenticated;
grant execute on function public.eva_open_cert_attest(uuid,uuid,jsonb),public.eva_open_cert_attestation_queue() to service_role;
notify pgrst,'reload schema';
commit;
