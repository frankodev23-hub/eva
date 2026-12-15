begin;
set local lock_timeout = '2s';

do $$
declare current_limit bigint;
begin
  current_limit := (eva_compact.capacity()->>'assumed_limit_bytes')::bigint;
  if current_limit is distinct from 8589934592::bigint then
    raise exception 'Unexpected EVA capacity limit: %', current_limit;
  end if;
end
$$;

create or replace function eva_compact.capacity()
returns jsonb language sql stable set search_path = '' as $$
  -- The confirmed 12 GB provisioned disk is treated as decimal GB.
  -- Reserve 2 GB before applying the normal database warning and stop thresholds.
  select jsonb_build_object(
    'database_bytes', database_bytes,
    'assumed_limit_bytes', budget_bytes,
    'used_percent', round(database_bytes::numeric * 100 / budget_bytes, 2),
    'state', case when database_bytes * 100 >= budget_bytes * 85 then 'stop'
                  when database_bytes * 100 >= budget_bytes * 75 then 'warning'
                  else 'ok' end
  )
  from (select pg_database_size(current_database()) as database_bytes,
               12000000000::bigint - 2000000000::bigint as budget_bytes) limits
$$;

do $$
declare
  result jsonb := eva_compact.capacity();
  bytes bigint := (result->>'database_bytes')::bigint;
begin
  if (result->>'assumed_limit_bytes')::bigint is distinct from 10000000000::bigint
     or result->>'state' is distinct from
        (case when bytes >= 8500000000 then 'stop'
              when bytes >= 7500000000 then 'warning' else 'ok' end)
     or has_function_privilege('anon', 'eva_compact.capacity()', 'execute')
     or has_function_privilege('authenticated', 'eva_compact.capacity()', 'execute') then
    raise exception 'EVA capacity verification failed';
  end if;
end
$$;

commit;
