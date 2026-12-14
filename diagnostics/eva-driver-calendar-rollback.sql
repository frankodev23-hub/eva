\set ON_ERROR_STOP on
begin;
set local lock_timeout='2s';
do $$
declare original record;
begin
  for original in select definition from private.eva_driver_calendar_rollback loop
    execute original.definition;
  end loop;
end $$;
drop function private.eva_driver_future_sheets(uuid,date,date);
drop table private.eva_driver_calendar_rollback;
commit;
