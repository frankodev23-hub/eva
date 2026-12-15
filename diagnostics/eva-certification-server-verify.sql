begin read only;
do $$
declare signature text;
begin
 foreach signature in array array['public.eva_open_cert_claim(uuid,uuid)','public.eva_open_cert_submit(uuid,uuid,uuid,jsonb)',
   'public.eva_open_cert_publish(uuid,uuid,uuid,jsonb)','public.eva_open_cert_status(uuid,boolean)'] loop
  if has_function_privilege('anon',signature,'execute') or not has_function_privilege('authenticated',signature,'execute') then
   raise exception 'Unexpected execution grant: %',signature;
  end if;
 end loop;
 foreach signature in array array['public.eva_open_cert_attest(uuid,uuid,jsonb)','public.eva_open_cert_attestation_queue()'] loop
  if has_function_privilege('anon',signature,'execute') or has_function_privilege('authenticated',signature,'execute')
   or not has_function_privilege('service_role',signature,'execute') then raise exception 'Trusted attestation is exposed or unavailable';end if;
 end loop;
 if exists(select from pg_class where oid in ('private.eva_open_cert_schedule'::regclass,'private.eva_open_cert_attempts'::regclass,
   'private.eva_open_cert_score_snapshots'::regclass)
   and (not relrowsecurity or has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE')
     or has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE'))) then raise exception 'Certification evidence is exposed';end if;
end $$;
rollback;
