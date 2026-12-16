begin;
-- Disable scheduled execution before reverting. External archives and audit rows remain intact.
drop function eva_archive.retire(uuid,uuid,text);
drop function eva_archive.export_rows(uuid,uuid);
drop function eva_archive.candidates(uuid);
drop function eva_archive.wal_bytes(uuid);
drop function eva_archive.authorize(uuid);
drop table eva_archive.company_access;
drop schema eva_archive;
drop role eva_inventory_archive_executor;
commit;
