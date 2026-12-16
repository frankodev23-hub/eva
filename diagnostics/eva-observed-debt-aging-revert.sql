begin;
do $$ begin execute (select definition from private.eva_observed_aging_rollback); end $$;
drop table private.eva_observed_aging_rollback;
notify pgrst,'reload schema';
commit;
