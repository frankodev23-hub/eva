-- Removes automatic entry points. Keeps all receipts, policies and snapshots.
begin;
drop function if exists public.eva_documentary_score_cycle(uuid,uuid,integer);
drop function if exists public.eva_documentary_reject(uuid,uuid,uuid,jsonb);
drop function if exists public.eva_documentary_status(uuid);
notify pgrst,'reload schema';
commit;
