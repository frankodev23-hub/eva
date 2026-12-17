begin;
create table if not exists private.eva_demo_access_log(
  id bigint generated always as identity primary key,
  company_id uuid not null,
  guest_id uuid not null,
  occurred_at timestamptz not null default clock_timestamp(),
  kind text not null check(kind in ('login','rejected','closed')),
  expires_at timestamptz
);
alter table private.eva_demo_access_log enable row level security;
revoke all on private.eva_demo_access_log from public,anon,authenticated,service_role;
create or replace function private.eva_demo_log_session()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.session_hash is distinct from old.session_hash then
  if old.session_hash is not null then
   insert into private.eva_demo_access_log(company_id,guest_id,kind) values(old.company_id,old.id,'closed');
  end if;
  if new.session_hash is not null then
   insert into private.eva_demo_access_log(company_id,guest_id,kind,expires_at)
    values(new.company_id,new.id,'login',least(new.session_end,new.expires_at));
  end if;
 elsif new.next_attempt is not null and new.next_attempt is distinct from old.next_attempt then
   insert into private.eva_demo_access_log(company_id,guest_id,kind) values(new.company_id,new.id,'rejected');
 end if;
 return new;
end
$$;
revoke all on function private.eva_demo_log_session() from public,anon,authenticated,service_role;
create or replace trigger eva_demo_access after update of session_hash,next_attempt on private.eva_demo_guest
 for each row execute function private.eva_demo_log_session();
commit;
