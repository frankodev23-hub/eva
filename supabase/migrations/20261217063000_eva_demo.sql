-- Supabase authenticates administrators. A demo session is deliberately not
-- a Supabase user, JWT, role grant, employee, invitation or Storage credential.
begin;
set local lock_timeout='2s';
create table if not exists private.eva_demo_guest(
 id uuid primary key default gen_random_uuid(),
 company_id uuid not null references public.companies(id),
 email text not null unique check(length(email)<=254 and email=lower(btrim(email)) and email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'),
 role_name text not null check(role_name in ('Administrador','Vendedor','Subvendedor','Facturación','Cuentas por cobrar','Ventas General','Conductor','Despachos','Secretaría','Créditos y Retornos','Operaciones','Empleado')),
 password_hash text not null, enabled boolean not null default true,
 created_at timestamptz not null default now(), last_seen timestamptz, expires_at timestamptz, revoked_at timestamptz,
 attempts int not null default 0, next_attempt timestamptz,
 session_hash bytea unique, session_end timestamptz
);
alter table private.eva_demo_guest enable row level security;
revoke all on private.eva_demo_guest from public,anon,authenticated,service_role;
create or replace function public.eva_demo_manage(c uuid,op text,guest uuid default null,mail text default null,
 simulated text default null,secret text default null,expiry timestamptz default null)
returns jsonb language plpgsql security definer set search_path='' as $m$
declare addr text:=lower(btrim(mail)); hashed text;
begin
 if auth.uid() is null or coalesce(private.company_access(c),'') not in ('owner','admin')
  or not exists(select from public.company_members where company_id=c and user_id=auth.uid() and active)
 then raise exception 'Acceso restringido' using errcode='42501';end if;
 if op in ('create','edit') and (addr is null or simulated is null or exists(select from auth.users where lower(email)=addr)) then
  raise exception 'Cuenta no disponible';end if;
 if op in ('create','password') then
  if secret is null or char_length(secret)<12 or octet_length(secret)>72 then raise exception 'Contraseña no válida';end if;
  hashed:=extensions.crypt(secret,extensions.gen_salt('bf',11));
 end if;
 if op='create' then
  insert into private.eva_demo_guest(company_id,email,role_name,password_hash,expires_at)
   values(c,addr,simulated,hashed,expiry);
 elsif op in ('edit','enable','disable','revoke','password') then
  update private.eva_demo_guest set
    email=case when op='edit' then addr else email end,role_name=case when op='edit' then simulated else role_name end,
    expires_at=case when op='edit' then expiry else expires_at end,
    enabled=case when op='enable' then true when op in ('disable','revoke') then false else enabled end,
    password_hash=coalesce(hashed,password_hash),revoked_at=case when op='revoke' then now() end,
    session_hash=null,session_end=null,attempts=0,next_attempt=null
  where company_id=c and id=guest and revoked_at is null;
  if not found then raise exception 'Invitado no disponible';end if;
 elsif op is distinct from 'list' then raise exception 'Acción inválida';end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',id,'email',email,'role',role_name,'active',enabled,
  'created',created_at,'last',last_seen,'expires',expires_at,'revoked',revoked_at) order by created_at desc),'[]'::jsonb)
  from private.eva_demo_guest where company_id=c);
exception when unique_violation or check_violation then raise exception 'Cuenta no disponible';
end $m$;
revoke all on function public.eva_demo_manage(uuid,text,uuid,text,text,text,timestamptz) from public,anon;
grant execute on function public.eva_demo_manage(uuid,text,uuid,text,text,text,timestamptz) to authenticated;

create or replace function public.eva_demo_enter(mail text,secret text) returns jsonb
language plpgsql security definer set search_path='' as $login$
declare g private.eva_demo_guest%rowtype; ticket text;
begin
 if octet_length(secret)>72 or secret is null or length(mail)>254 then return null;end if;
 select * into g from private.eva_demo_guest where email=lower(btrim(mail)) and enabled and revoked_at is null
  and (expires_at is null or expires_at>now()) and (next_attempt is null or next_attempt<=now()) for update;
 if not found then return null; end if;
 if extensions.crypt(secret,g.password_hash) is distinct from g.password_hash then
  update private.eva_demo_guest set attempts=least(10,attempts+1),
    next_attempt=now()+make_interval(secs=>least(300,power(2,attempts)::int)) where id=g.id;
  return null;
 end if;
 ticket:=encode(extensions.gen_random_bytes(32),'hex');
 update private.eva_demo_guest set session_hash=extensions.digest(ticket,'sha256'),attempts=0,next_attempt=null,
   session_end=now()+interval '2 hours',last_seen=now() where id=g.id;
 return jsonb_build_object('ticket',ticket,'role',g.role_name);
end $login$;
create or replace function public.eva_demo_session(ticket text,logout boolean default false) returns text
language plpgsql security definer set search_path='' as $session$
declare k bytea; label text;
begin
 if ticket is null or length(ticket)<>64 then return null;end if;
 k:=extensions.digest(ticket,'sha256');
 if logout then update private.eva_demo_guest set session_hash=null,session_end=null where session_hash=k;return null;end if;
 select role_name into label from private.eva_demo_guest where session_hash=k and enabled and revoked_at is null
  and session_end>now() and (expires_at is null or expires_at>now());
 return label;
end $session$;
revoke all on function public.eva_demo_enter(text,text),public.eva_demo_session(text,boolean) from public,authenticated;
grant execute on function public.eva_demo_enter(text,text),public.eva_demo_session(text,boolean) to anon;
notify pgrst,'reload schema';
commit;