begin read only;
do $$
begin
 if to_regclass('private.eva_open_cert_attempts') is not null then raise exception 'Certification already installed';end if;
 if to_regclass('eva_sync.open_balance_seen') is null or to_regclass('private.eva_score_queue') is null
   or to_regprocedure('public.ev_stage_authorize(uuid)') is null
   or to_regprocedure('public.eva_score_process(uuid,integer)') is null
   or to_regprocedure('public.eva_admin_can_view_sync(uuid)') is null then
   raise exception 'Missing authorization, publication or EVA Score dependency';
 end if;
 if not exists(select from public.companies where id='32a84624-e9e4-45da-af42-e9446f8f45a9' and netsuite_account='5616726') then
  raise exception 'CAD binding does not match';
 end if;
end $$;
rollback;
