begin;

create function public.start_eva_credit_transaction_range(target_company uuid, first_day date, last_day date)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  run jsonb;
  today date := (now() at time zone 'America/New_York')::date;
begin
  if first_day is null or last_day is null or first_day > last_day or last_day > today then
    raise exception 'Indica un período de créditos válido hasta hoy.';
  end if;
  if not coalesce(private.company_access(target_company) in ('owner','admin'),false) then
    raise exception using errcode='42501', message='Sin acceso a la actualización de créditos.';
  end if;
  run := public.start_eva_selected_transaction_sync(target_company,'credit',null);
  update public.eva_transaction_archive_runs
    set starts_on=first_day, ends_on=last_day
    where company_id=target_company and run_id=(run->>'id')::uuid;
  return run || jsonb_build_object('from',first_day,'to',last_day);
end
$$;
revoke all on function public.start_eva_credit_transaction_range(uuid,date,date) from public,anon,authenticated;
grant execute on function public.start_eva_credit_transaction_range(uuid,date,date) to authenticated;

commit;
