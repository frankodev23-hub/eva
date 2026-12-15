begin;
do $$
declare saved text;
begin
 for saved in select definition from private.eva_score_v2_reader_backup loop
   execute saved;
 end loop;
end $$;
drop table private.eva_score_v2_reader_backup;
notify pgrst,'reload schema';
commit;
