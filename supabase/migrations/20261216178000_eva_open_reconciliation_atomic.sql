begin;

alter table private.eva_open_cert_attempts add column if not exists protected_documents jsonb;

create function public.eva_open_cert_publish_reconciled(c uuid,h uuid,attempt uuid,rows jsonb,manifests jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 captured private.eva_open_cert_attempts%rowtype;
 item jsonb;
 observed timestamptz;
 last_observed timestamptz;
 cutoff timestamptz;
 issues text[];
 control_latest text;
 expected_latest timestamptz;
 publication jsonb;
 missing_evidence jsonb;
begin
 perform public.ev_stage_authorize(c);
 if not private.eva_open_cert_lease(c,h) then raise insufficient_privilege; end if;

 select * into strict captured from private.eva_open_cert_attempts a
 where (a.company_id,a.id,a.holder)=(c,attempt,h) for update;
 if captured.finished_at is not null and captured.evidence=manifests then
   return jsonb_build_object('run_id',captured.run_id,'reasons',captured.reasons);
 end if;
 if captured.run_id is not null or captured.finished_at is not null then
   raise invalid_parameter_value using message='Attempt is already bound to evidence';
 end if;

 if jsonb_typeof(manifests) is distinct from 'array' then raise invalid_parameter_value; end if;
 if jsonb_array_length(manifests)<>4 or pg_column_size(manifests)>3000000 then raise invalid_parameter_value; end if;
 cutoff:=clock_timestamp();
 for item in select value from jsonb_array_elements(manifests) with ordinality order by ordinality loop
   if coalesce(item->>'capturedAt','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
     or not pg_input_is_valid(item->>'capturedAt','timestamp with time zone') then
     raise invalid_parameter_value using message='Invalid capture timestamp';
   end if;
   observed:=(item->>'capturedAt')::timestamptz;
   if observed<greatest(captured.started_at,cutoff-interval '12 minutes')
      or observed>cutoff or observed<last_observed then
     raise invalid_parameter_value using message='Capture outside the attempt window';
   end if;
   last_observed:=observed;
 end loop;

 control_latest:=nullif(manifests#>>'{0,control,total,modified}','');
 if control_latest is not null then
   select max(to_timestamp(entry->>'modified','MM/DD/YYYY HH12:MI AM'))
   into expected_latest
   from jsonb_each(manifests#>'{0,control,locations}') loc(id,entry);
   if to_timestamp(control_latest,'MM/DD/YYYY HH12:MI AM') is distinct from expected_latest then
     raise invalid_parameter_value using message='Control maximum timestamp differs';
   end if;
 end if;

 publication:=public.eva_open_cert_publish(c,h,attempt,rows);
 issues:=public.eva_open_cert_submit(c,h,attempt,manifests);
 if issues is null or exists(select from unnest(issues) reason
           where reason not in ('independent_attestation_pending','unresolved_missing_documents')) then
   raise invalid_parameter_value using message='Publication and manifests disagree',detail=array_to_string(issues,', ');
 end if;

 select a.run_id into strict captured.run_id from private.eva_open_cert_attempts a
 where (a.company_id,a.id,a.holder)=(c,attempt,h);
 select coalesce(jsonb_agg(jsonb_build_object('internal_id',i.internal_id,'balance',i.payload->>'amount_remaining',
   'status',i.payload->>'status','last_modified_at',i.payload->>'last_modified_at') order by i.internal_id),'[]'::jsonb)
   into missing_evidence
 from eva_sync.invoices i
 where i.company_id=c and i.payload->>'currency'='USD' and eva_sync.ev_numeric(i.payload->>'amount_remaining')>0
   and not exists(select from eva_sync.open_balance_seen s
     where (s.company_id,s.source,s.internal_id,s.last_seen_run)=(c,'openInvoices',i.internal_id,captured.run_id));
 if jsonb_array_length(missing_evidence) is distinct from (publication->>'missing_retained')::integer then
   raise invalid_parameter_value using message='Protected document count differs';
 end if;
 update private.eva_open_cert_attempts a set protected_documents=missing_evidence
 where (a.company_id,a.id)=(c,attempt);
 return jsonb_build_object('run_id',captured.run_id,'reasons',issues);
end $$;

revoke all on function public.eva_open_cert_publish_reconciled(uuid,uuid,uuid,jsonb,jsonb) from public,anon;
grant execute on function public.eva_open_cert_publish_reconciled(uuid,uuid,uuid,jsonb,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
