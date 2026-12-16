begin;
set local lock_timeout='2s';
do $revert$
declare original text;
begin
  for original in select definition from private.eva_score_zero_exposure_rollback order by signature loop
    execute original;
  end loop;
end
$revert$;
drop table private.eva_score_zero_exposure_rollback;
drop function private.eva_score_zero_base(jsonb,integer,boolean);
drop function private.eva_verified_zero_exposure(uuid,text,uuid,timestamptz);
commit;
