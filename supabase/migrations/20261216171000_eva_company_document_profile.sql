begin;
create table if not exists private.eva_company_document_profiles (
  company_id uuid primary key references public.companies(id),
  fields jsonb not null default '{}'::jsonb,
  logo bytea,
  updated_at timestamptz not null default now(),
  updated_by uuid not null,
  check (logo is null or octet_length(logo) between 33 and 262144)
);
alter table private.eva_company_document_profiles enable row level security;
revoke all on private.eva_company_document_profiles from public,anon,authenticated,service_role;

create function public.eva_company_document_profile(c uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare profile private.eva_company_document_profiles%rowtype;
begin
  if coalesce(private.company_access(c)::text,'') not in ('owner','admin') then
    raise insufficient_privilege;
  end if;
  select * into profile from private.eva_company_document_profiles where company_id=c;
  return jsonb_build_object('fields',coalesce(profile.fields,'{}'::jsonb),
    'logo',encode(profile.logo,'base64'),'updated_at',profile.updated_at);
end $$;

create function public.eva_save_company_document_profile(c uuid, details jsonb, logo_data text, expected_version timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare item record; image bytea; version timestamptz;
begin
  if coalesce(private.company_access(c)::text,'') not in ('owner','admin') then
    raise insufficient_privilege;
  end if;
  if jsonb_typeof(details) is distinct from 'object' or octet_length(details::text)>10000 then
    raise invalid_parameter_value;
  end if;
  for item in select * from jsonb_each(details) loop
    if item.key not in ('legalName','tradeName','address','address2','city','region','postalCode','country',
      'phone','phone2','email','website','taxId','additional','footer')
      or jsonb_typeof(item.value) <> 'string'
      or length(item.value #>> '{}') > (case when item.key='additional' then 1000 when item.key='footer' then 180 else 160 end) then
      raise invalid_parameter_value;
    end if;
  end loop;
  if logo_data is not null then
    if length(logo_data)>360000 then raise invalid_parameter_value; end if;
    image:=decode(logo_data,'base64');
    if octet_length(image) not between 33 and 262144
      or encode(substring(image from 1 for 16),'hex')<>'89504e470d0a1a0a0000000d49484452' then
      raise invalid_parameter_value;
    end if;
    if get_byte(image,16)<>0 or get_byte(image,17)<>0 or get_byte(image,20)<>0 or get_byte(image,21)<>0
      or get_byte(image,18)*256+get_byte(image,19) not between 1 and 480
      or get_byte(image,22)*256+get_byte(image,23) not between 1 and 480 then
      raise invalid_parameter_value;
    end if;
  end if;
  perform 1 from public.companies where id=c for update;
  select updated_at into version from private.eva_company_document_profiles where company_id=c;
  if version is distinct from expected_version then raise serialization_failure; end if;
  insert into private.eva_company_document_profiles values(c,details,image,clock_timestamp(),auth.uid())
  on conflict(company_id) do update set fields=excluded.fields,logo=excluded.logo,
    updated_at=excluded.updated_at,updated_by=excluded.updated_by;
  return public.eva_company_document_profile(c);
end $$;

-- The wrapper enforces the existing document role and scope via its exact-document reader.
create function public.eva_document_print_with_profile(c uuid, reference text, context text, document_id text, kind text)
returns jsonb language sql stable security definer set search_path='' set statement_timeout='5s' as $$
  with allowed as materialized (
    select public.eva_document_print_detail(c,reference,context,document_id,kind) as payload
  )
  select case when jsonb_typeof(payload->'document')='object' and
     jsonb_typeof(payload->'lines')='array' and jsonb_array_length(payload->'lines')>0
    then payload || jsonb_build_object('currentCompanyProfile',(
      select jsonb_build_object('fields',p.fields - 'additional','logo',encode(p.logo,'base64'))
      from private.eva_company_document_profiles p where p.company_id=c
    ))
    else payload end from allowed
$$;
revoke all on function public.eva_company_document_profile(uuid),public.eva_save_company_document_profile(uuid,jsonb,text,timestamptz),
  public.eva_document_print_with_profile(uuid,text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.eva_company_document_profile(uuid),public.eva_save_company_document_profile(uuid,jsonb,text,timestamptz),
  public.eva_document_print_with_profile(uuid,text,text,text,text) to authenticated;
notify pgrst,'reload schema';
commit;
