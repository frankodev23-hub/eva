begin;
set local lock_timeout='2s';
do $revert$
declare original text;
begin
  select definition into strict original from private.eva_settlement_decimal_rollback;
  execute original;
end
$revert$;
drop table private.eva_settlement_decimal_rollback;
drop function private.eva_settlement_amount(text);
commit;
