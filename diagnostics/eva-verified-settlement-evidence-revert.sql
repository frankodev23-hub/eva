begin;
do $$ declare saved text; begin
  for saved in select definition from private.eva_verified_settlements_rollback loop execute saved; end loop;
end $$;
drop table private.eva_verified_settlements_rollback;
update private.eva_201_release_gates set verified_history=false;
drop function private.eva_score_v2_before_history(uuid,uuid,integer);
drop function private.eva_score_attach_timeliness(jsonb,integer,integer,integer,jsonb);
drop function private.eva_verified_invoice_settlements(uuid,text,date,date);
commit;
