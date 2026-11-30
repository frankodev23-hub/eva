begin;

create function public.followup_customer_contacts(target_company uuid, customer_ids text[])
returns table (internal_id text, name text, phone text) language sql stable security definer set search_path = '' as $$
  select c.internal_id, coalesce(nullif(c.fields->>'Company Name', ''), nullif(c.fields->>'Name', ''), 'Cliente ' || c.internal_id),
    coalesce(nullif(c.fields->>'Phone', ''), nullif(c.fields->>'Office Phone', ''))
  from public.customers c
  where c.company_id = target_company and c.internal_id = any(customer_ids)
    and cardinality(customer_ids) <= 100 and private.company_access(target_company) is not null
$$;

create function private.followup_name_key(value text)
returns text language sql immutable set search_path = '' as $$
  select btrim(regexp_replace(translate(lower(coalesce(value, '')),
    'áéíóúüñ', 'aeiouun'), '[^[:alnum:]]+', ' ', 'g'))
$$;

create function public.find_followup_customers(target_company uuid, customer_name text)
returns table (internal_id text, name text, phone text, exact boolean)
language sql stable security definer set search_path = '' as $$
  with input as (select private.followup_name_key(left(customer_name, 120)) as key),
  candidates as (
    select c.internal_id,
      coalesce(nullif(c.fields->>'Company Name', ''), nullif(c.fields->>'Name', ''), 'Cliente ' || c.internal_id) as name,
      coalesce(nullif(c.fields->>'Phone', ''), nullif(c.fields->>'Office Phone', '')) as phone,
      private.followup_name_key(c.fields->>'Company Name') as company_key,
      private.followup_name_key(c.fields->>'Name') as name_key
    from public.customers c where c.company_id = target_company
      and private.company_access(target_company) is not null
  )
  select c.internal_id, c.name, c.phone, i.key in (c.company_key, c.name_key) as exact
  from candidates c cross join input i
  where i.key <> '' and (strpos(c.company_key, i.key) > 0 or strpos(c.name_key, i.key) > 0)
  order by exact desc, c.name, c.internal_id limit 26
$$;

create function public.schedule_followup_note(target_company uuid, target_note uuid, activity_due timestamptz)
returns boolean language sql security definer set search_path = '' as $$
  with scheduled as (
    update public.customer_followups f
    set kind = 'activity', due_at = activity_due, assignee_id = auth.uid()
    where f.company_id = target_company and f.id = target_note
      and f.kind = 'note' and btrim(f.body) <> '' and activity_due > now()
      and private.company_access(f.company_id) is not null
      and (auth.uid() = f.author_id or private.company_access(f.company_id) in ('owner', 'admin'))
    returning f.id
  ) select exists (select 1 from scheduled)
$$;

revoke all on function private.followup_name_key(text), public.find_followup_customers(uuid, text),
  public.followup_customer_contacts(uuid, text[]),
  public.schedule_followup_note(uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.find_followup_customers(uuid, text), public.followup_customer_contacts(uuid, text[]),
  public.schedule_followup_note(uuid, uuid, timestamptz) to authenticated;

commit;
