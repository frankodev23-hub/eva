begin;
set local lock_timeout='3s';

create function public.eva_documentary_reject(c uuid,h uuid,attempt uuid,diagnostic jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  perform public.ev_stage_authorize(c);
  if not private.eva_open_cert_lease(c,h) then raise insufficient_privilege; end if;
  if jsonb_typeof(diagnostic) is distinct from 'object' or pg_column_size(diagnostic)>65536
     or coalesce(length(diagnostic->>'message'),0) not between 1 and 300 then raise invalid_parameter_value; end if;
  update private.eva_open_cert_attempts a
  set finished_at=clock_timestamp(),reasons=array['capture_rejected'],evidence=jsonb_build_object('diagnostic',diagnostic)
  where (a.company_id,a.id,a.holder)=(c,attempt,h) and a.run_id is null and a.finished_at is null;
  return found;
end $$;

create function public.eva_documentary_score_cycle(c uuid,h uuid,take integer default 35)
returns integer language plpgsql security definer set search_path='' set statement_timeout='7s' as $$
declare
  accepted uuid;
  policy private.eva_intelligence_policies%rowtype;
begin
  perform public.ev_stage_authorize(c);
  if not private.eva_open_cert_lease(c,h) then raise insufficient_privilege; end if;
  if not pg_try_advisory_xact_lock(hashtextextended(c::text||':score-v2',0)) then return 0; end if;
  select v.* into policy from private.eva_intelligence_policies v
  where (v.company_id,v.model,v.version)=(c,'financial',2) for update;
  if not found or (policy.rules->>'maximum_capture_hours') is null
     or (policy.rules->>'maximum_capture_hours')::int not between 1 and 48 then return 0; end if;

  select a.run_id into accepted
  from eva_sync.publication_pilot p
  join eva_sync.publication_history ph
    on (ph.company_id,ph.source,ph.run_id,ph.published_at)=(p.company_id,p.source,p.run_id,p.published_at)
  join private.eva_open_cert_attempts a
    on (a.company_id,a.run_id,a.published_at)=(p.company_id,p.run_id,p.published_at)
  where (p.company_id,p.source)=(c,'openInvoices')
    and p.published_at between now()-make_interval(hours=>least(48,(policy.rules->>'maximum_capture_hours')::int)) and now()
    and a.finished_at is not null and a.documents>0
    and a.evidence#>>'{0,report}'='2895' and a.evidence#>>'{1,report}'='2883'
    and a.evidence#>>'{2,report}'='2883' and a.evidence#>>'{3,report}'='2895'
    and a.documents::text=p.result->>'rows'
    and a.evidence#>>'{0,total}'=a.documents::text and a.evidence#>>'{1,total}'=a.documents::text
    and a.evidence#>>'{2,total}'=a.documents::text and a.evidence#>>'{3,total}'=a.documents::text
    and jsonb_typeof(a.documentary_fingerprints)='array' and jsonb_array_length(a.documentary_fingerprints)=4
    and not exists (select from jsonb_array_elements(a.documentary_fingerprints) with ordinality f(item,n)
      where coalesce(f.item->>'documents_sha256','') !~ '^[a-f0-9]{64}$'
        or f.item->>'report' is distinct from a.evidence->(f.n::int-1)->>'report'
        or f.item->>'raw_sha256' is distinct from a.evidence->(f.n::int-1)->>'hash'
        or coalesce(f.item->>'raw_sha256','') !~ '^[a-f0-9]{64}$')
    and private.eva_documentary_absences_resolved(c,a.run_id,a.published_at,p.result,a.protected_documents)
    and (a.reasons=array['independent_attestation_pending'] or (a.certified_at is not null and a.attestation is not null));
  if not found then return 0; end if;

  if policy.approved_at is null then
    if policy.rules->>'minimum_documents' is distinct from '5'
      or policy.rules->>'minimum_coverage' is distinct from '35'
      or policy.rules->>'allow_reconciled_provisional' is distinct from 'true'
      or not exists(select from private.eva_score_policy baseline where baseline.version=1
        and baseline.settings->'factors'=policy.rules->'factors' and jsonb_array_length(baseline.settings->'factors')=7)
      or exists(select from private.eva_intelligence_snapshots s
        where (s.company_id,s.model,s.policy_version)=(c,'financial',2)) then
      return 0;
    end if;
    update private.eva_intelligence_policies v
    set approved_at=now(),rules=v.rules||jsonb_build_object('activation_run_id',accepted,'activation_mode','documentary_auto')
    where (v.company_id,v.model,v.version)=(c,'financial',2);
  end if;

  return public.eva_score_v2_step(c,h,greatest(1,least(coalesce(take,35),35)));
end $$;

create function public.eva_documentary_status(c uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not private.eva_open_cert_cad(c) or not coalesce(public.eva_admin_can_view_sync(c),false) then
    raise insufficient_privilege;
  end if;
  return jsonb_build_object(
    'last_valid',(select max(a.finished_at) from private.eva_open_cert_attempts a
      join eva_sync.publication_history p on (p.company_id,p.source,p.run_id,p.published_at)=(a.company_id,'openInvoices',a.run_id,a.published_at)
      where a.company_id=c and a.finished_at is not null and (a.reasons=array['independent_attestation_pending'] or a.certified_at is not null)
        and private.eva_documentary_absences_resolved(c,a.run_id,a.published_at,p.result,a.protected_documents)),
    'last_rejection',(select jsonb_build_object('at',a.finished_at,'message',a.evidence#>>'{diagnostic,message}')
      from private.eva_open_cert_attempts a where a.company_id=c and a.reasons=array['capture_rejected']
      order by a.finished_at desc limit 1),
    'activated_at',(select approved_at from private.eva_intelligence_policies where (company_id,model,version)=(c,'financial',2)),
    'evaluated',(select count(*) from private.eva_score_current where company_id=c and policy_version=2 and metrics->>'score' is not null)
  );
end $$;

revoke all on function public.eva_documentary_reject(uuid,uuid,uuid,jsonb),
 public.eva_documentary_score_cycle(uuid,uuid,integer),public.eva_documentary_status(uuid) from public,anon;
grant execute on function public.eva_documentary_reject(uuid,uuid,uuid,jsonb),
 public.eva_documentary_score_cycle(uuid,uuid,integer),public.eva_documentary_status(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
