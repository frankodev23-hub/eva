begin;
do $$ declare stored record;
begin
  for stored in select definition from private.eva_documentary_resolution_backup loop
    execute stored.definition;
  end loop;
end $$;
drop table private.eva_documentary_resolution_backup;
drop function private.eva_pending_documentary_ids(jsonb);
drop function private.eva_documentary_absences_resolved(uuid,uuid,timestamptz,jsonb,jsonb);
drop function private.eva_confirmed_invoice_exclusion(uuid,text,timestamptz);
notify pgrst,'reload schema';
commit;
