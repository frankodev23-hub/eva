-- Quiesce the writer. Historical records and their provenance remain available.
begin;
set local lock_timeout='2s';
drop function private.eva_load_financial_history(uuid,text,date,date,text,timestamptz,integer,integer,text,text);
commit;
