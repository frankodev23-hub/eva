begin;
set local lock_timeout='2s';
do $revert$
declare
  original text := pg_get_functiondef('eva_compact.capacity()'::regprocedure);
begin
  if strpos(original,'20000000000::bigint-4000000000::bigint')=0 then
    raise exception 'Unexpected current EVA capacity definition';
  end if;
  execute replace(original,'20000000000::bigint-4000000000::bigint',
    '12000000000::bigint-2000000000::bigint');
end
$revert$;
commit;
