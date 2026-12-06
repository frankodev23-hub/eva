begin;

create or replace function public.sync_eva_general_credit_934(target_company uuid, records jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare inserted integer;
begin
  if not coalesce(private.can_sync_eva_netsuite(target_company),false)
    or not coalesce(private.company_access(target_company) in ('owner','admin'),false) then
    raise exception using errcode='42501', message='Sin acceso para sincronizar el detalle de créditos.';
  end if;
  if jsonb_typeof(records) is distinct from 'array' or jsonb_array_length(records)>250 then
    raise exception 'Lote del detalle de créditos inválido.';
  end if;
  if exists (select from jsonb_array_elements(records) r
     where coalesce(r->>'row_key','') !~ '^[0-9a-f]{64}:[1-9][0-9]{0,6}$'
       or nullif(r->>'credit_date','') is null or nullif(r->>'document_number','') is null) then
    raise exception 'Hay líneas del detalle de créditos sin fecha o documento.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('eva-credit-934:' || target_company::text,0));
  with incoming as materialized (
    select r->>'row_key' as row_key, (r->>'credit_date')::date as credit_date,
      r->>'document_number' as document_number, coalesce(r->>'location','') as location,
      r-'row_key' as fields, split_part(r->>'row_key',':',2)::integer as occurrence,
      private.eva_credit_934_identity(r) as identity
    from jsonb_array_elements(records) r
  ), documents as (
    select distinct credit_date,document_number from incoming
  ), stored_counts as (
    select e.credit_date,e.document_number,private.eva_credit_934_identity(e.fields) as identity,
      count(*) as occurrences
    from documents d
    join public.eva_general_credit_lines e
      on e.company_id=target_company and e.credit_date=d.credit_date and e.document_number=d.document_number
    group by 1,2,3
  )
  insert into public.eva_general_credit_lines(company_id,row_key,credit_date,document_number,location,fields)
  select target_company,i.row_key,i.credit_date,i.document_number,i.location,i.fields
  from incoming i
  left join stored_counts e using (credit_date,document_number,identity)
  where i.occurrence > coalesce(e.occurrences,0)
  on conflict(company_id,row_key) do nothing;
  get diagnostics inserted=row_count;
  return inserted;
end
$$;
revoke all on function public.sync_eva_general_credit_934(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.sync_eva_general_credit_934(uuid,jsonb) to authenticated;

commit;
