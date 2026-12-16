begin;
set local lock_timeout='2s';

do $preflight$
begin
  if (eva_compact.capacity()->>'assumed_limit_bytes')::bigint is distinct from 10000000000::bigint then
    raise exception 'Unexpected previous EVA capacity budget';
  end if;
end
$preflight$;

create or replace function eva_compact.capacity()
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object(
    'database_bytes',database_bytes,
    'assumed_limit_bytes',budget_bytes,
    'used_percent',round(database_bytes::numeric*100/budget_bytes,2),
    'state',case when database_bytes*100>=budget_bytes*85 then 'stop'
                 when database_bytes*100>=budget_bytes*75 then 'warning'
                 else 'ok' end
  )
  from (select pg_database_size(current_database()) database_bytes,
               20000000000::bigint-4000000000::bigint budget_bytes) limits
$$;

do $verify$
declare
  result jsonb := eva_compact.capacity();
  size_bytes bigint := (result->>'database_bytes')::bigint;
begin
  if (result->>'assumed_limit_bytes')::bigint is distinct from 16000000000::bigint
     or result->>'state' is distinct from
        (case when size_bytes>=13600000000 then 'stop'
              when size_bytes>=12000000000 then 'warning' else 'ok' end)
     or has_function_privilege('anon','eva_compact.capacity()','execute')
     or has_function_privilege('authenticated','eva_compact.capacity()','execute') then
    raise exception 'EVA capacity verification failed';
  end if;
end
$verify$;
commit;
