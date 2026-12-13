\set ON_ERROR_STOP on
begin;
do $$
declare c uuid; owner_user uuid; lease uuid:=gen_random_uuid(); g jsonb; p eva_sync.publication_pilot; k text:='["EVA-200-SYNTHETIC"]';
begin
  if current_setting('cron.launch_active_jobs',true) is distinct from 'off' then raise exception 'Requires isolated restore'; end if;
  select m.company_id,m.user_id into strict c,owner_user
  from public.company_members m join public.company_roles r on (r.company_id,r.id)=(m.company_id,m.role_id)
  where m.active and r.access_level='owner'
    and exists (select from eva_sync.publication_pilot publication where publication.company_id=m.company_id and publication.source='invoices')
  limit 1;
  perform set_config('request.jwt.claim.sub',owner_user::text,true);
  insert into eva_sync.scheduler_pilot(company_id,lease_id,expires_at) values(c,lease,now()+interval '10 minutes')
    on conflict(company_id) do update set lease_id=excluded.lease_id,expires_at=excluded.expires_at;
  if (eva_compact.prepare_next_eva_report()->>'status') is distinct from 'busy' then
    raise exception 'Reporting did not defer to active synchronization';
  end if;
  delete from eva_sync.financial_checks where company_id=c;
  update eva_sync.publication_pilot set published_at=now()-interval '7 minutes' where company_id=c;
  update eva_sync.publication_pilot set published_at=now() where company_id=c and source='customerBalances';
  g:=public.ev_financial_check(c,lease);
  if g#>>'{generation,reason}' not in ('publication_skew','different_windows') or g->>'status'<>'provisional'
    or coalesce((g#>>'{generation,source_cutoff_verified}')::boolean,true)
    or (select count(*) from jsonb_object_keys(g#>'{generation,sources}'))<>6 then
    raise exception 'Generation accepted mismatched feeds or failed to attach evidence';
  end if;

  select * into strict p from eva_sync.publication_pilot where company_id=c and source='invoices';
  insert into eva_sync.staging_rows(company_id,run_id,batch_no,row_key,payload)
  values(c,p.run_id,0,k::jsonb,'{"internal_id":"EVA-200-SYNTHETIC"}');
  if not exists(select from eva_sync.ingest_observations where (company_id,source,record_key)=(c,'invoices',k)
    and detected_at is not null and published_at is null) then
    raise exception 'Missing first detection';
  end if;
  update eva_sync.publication_pilot set published_at=clock_timestamp() where company_id=c and source='invoices';
  if not exists(select from eva_sync.ingest_observations where (company_id,source,record_key)=(c,'invoices',k)
    and detected_at<=published_at) then raise exception 'Missing first publication'; end if;
  perform public.ev_record_ingest_phases(c,lease,'invoices',true,'{"download":10,"processing":3,"staging":6,"publication":1}');
  if not exists(select from eva_sync.ingest_phase_timings where company_id=c and source='invoices' and phases->>'download'='10') then
    raise exception 'Phase timings not written';
  end if;
  raise notice 'Generation evidence, first detection/publication and phase timing passed';
end $$;
rollback;
