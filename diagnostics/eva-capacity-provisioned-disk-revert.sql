begin;
set local lock_timeout = '2s';

do $$
begin
  if (eva_compact.capacity()->>'assumed_limit_bytes')::bigint
     is distinct from 10000000000::bigint then
    raise exception 'Unexpected EVA capacity limit; rollback cancelled';
  end if;
end
$$;

create or replace function eva_compact.capacity()
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('database_bytes', b, 'assumed_limit_bytes', 8589934592::bigint,
    'used_percent', round(b::numeric * 100 / 8589934592, 2),
    'state', case when b >= 8589934592::numeric * 0.85 then 'stop'
                  when b >= 8589934592::numeric * 0.75 then 'warning' else 'ok' end)
  from (select pg_database_size(current_database()) b) q
$$;

commit;
