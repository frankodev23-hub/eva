begin;
drop function if exists public.eva_demo_enter(text,text),public.eva_demo_session(text,boolean),public.eva_demo_manage(uuid,text,uuid,text,text,text,timestamptz);
update private.eva_demo_guest set session_hash=null,session_end=null;
-- Preserve all guest accounts, inaccessible outside the private schema.
notify pgrst,'reload schema';
commit;