begin;

-- Administrative scheduler for the three compact loaders shipped in 06C3A.
do $$
begin
  if to_regprocedure('eva_compact.capacity()') is null
    or to_regprocedure('eva_compact.load_sales_details(uuid,uuid,date,date)') is null
    or to_regprocedure('eva_compact.load_sales_orders(uuid,uuid,date,date)') is null
    or to_regprocedure('eva_compact.load_item_fulfillments(uuid,uuid,date,date)') is null then
    raise exception 'Instala 06C3A antes de crear el programador histórico.';
  end if;
end $$;

create table eva_compact.historical_jobs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  date_from date not null,
  date_to date not null,
  paused boolean not null default false,
  created_at timestamptz not null default now(),
  unique (company_id,date_from,date_to),
  check (date_from <= date_to)
);

create table eva_compact.historical_blocks (
  id bigint generated always as identity primary key,
  job_id uuid not null references eva_compact.historical_jobs(id),
  source text not null check (source in ('salesDetails','salesOrders','fulfillments')),
  date_from date not null,
  date_to date not null,
  state text not null default 'pending' check (state in ('pending','split','confirmed')),
  run_id uuid,
  result jsonb,
  unique (job_id,source,date_from,date_to),
  check (date_to-date_from between 0 and 30),
  check (state <> 'confirmed' or (run_id is not null and result is not null))
);
create unique index ev_historical_confirmed_run
  on eva_compact.historical_blocks(run_id) where state='confirmed';
alter table eva_compact.historical_jobs enable row level security;
alter table eva_compact.historical_blocks enable row level security;
revoke all on eva_compact.historical_jobs,eva_compact.historical_blocks from public,anon,authenticated,service_role;

create function eva_compact.plan_history(c uuid,d1 date,d2 date,days integer default 7)
returns uuid language plpgsql set search_path='' as $$
declare job uuid;
begin
  if c is null or d1 is null or d2 is null or days is null
    or days not between 1 and 31 or d2-d1 not between 0 and 36525 then
    raise exception 'Período o tamaño de bloque inválido.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(816203001);
  select id into job from eva_compact.historical_jobs
    where company_id=c and date_from=d1 and date_to=d2;
  if found then return job; end if;

  if exists (select from eva_compact.historical_jobs
    where company_id=c and date_from<=d2 and date_to>=d1) then
    raise exception 'El período ya forma parte de otro trabajo histórico.';
  end if;

  -- Existing 06C3A pilot imports cannot be overwritten by a new plan.
  if exists (select from eva_compact.import_blocks
    where company_id=c and source in ('salesDetails','salesOrders','fulfillments')
      and date_from<=d2 and date_to>=d1) then
    raise exception 'El período se cruza con un bloque compacto ya confirmado. Planifica solo los períodos pendientes.';
  end if;

  insert into eva_compact.historical_jobs(company_id,date_from,date_to)
    values(c,d1,d2) returning id into job;
  insert into eva_compact.historical_blocks(job_id,source,date_from,date_to)
    select job,s,d1+i,least(d2,d1+i+days-1)
    from pg_catalog.generate_series(0,d2-d1,days) i
    cross join unnest(array['salesDetails','salesOrders','fulfillments']) s;
  return job;
end $$;

create function eva_compact.pause_history(job uuid, should_pause boolean)
returns boolean language sql set search_path='' as $$
  update eva_compact.historical_jobs set paused=should_pause where id=job returning paused;
$$;

create function eva_compact.next_history_block(job uuid)
returns table(block_id bigint,source text,date_from date,date_to date)
language sql stable set search_path='' as $$
  select b.id,b.source,b.date_from,b.date_to
  from eva_compact.historical_blocks b join eva_compact.historical_jobs j on j.id=b.job_id
  where j.id=job and not j.paused and b.state='pending'
  order by b.date_from,b.source,b.date_to,b.id limit 1;
$$;

create function eva_compact.split_history_block(block_id bigint)
returns void language plpgsql set search_path='' as $$
declare b eva_compact.historical_blocks; midpoint date;
begin
  perform pg_catalog.pg_advisory_xact_lock(816203001);
  select * into strict b from eva_compact.historical_blocks where id=block_id for update;
  if b.state='split' then return; end if;
  if b.state<>'pending' or b.date_from=b.date_to then
    raise exception 'Solo se pueden dividir bloques pendientes de más de un día.';
  end if;
  midpoint := b.date_from+(b.date_to-b.date_from)/2;
  insert into eva_compact.historical_blocks(job_id,source,date_from,date_to)
    values(b.job_id,b.source,b.date_from,midpoint),(b.job_id,b.source,midpoint+1,b.date_to);
  update eva_compact.historical_blocks set state='split' where id=b.id;
end $$;

create function eva_compact.confirm_history_block(block_id bigint, staging_run uuid)
returns jsonb language plpgsql set search_path='' as $$
declare
  b eva_compact.historical_blocks;
  j eva_compact.historical_jobs;
  loaded jsonb;
  captured eva_sync.sync_runs;
begin
  perform pg_catalog.pg_advisory_xact_lock(816203001);
  select * into strict b from eva_compact.historical_blocks where id=block_id for update;
  select * into strict j from eva_compact.historical_jobs where id=b.job_id for update;
  if b.state='confirmed' and b.run_id=staging_run then return b.result; end if;
  if b.state<>'pending' or j.paused then raise exception 'El bloque no está disponible para importar.'; end if;
  if eva_compact.capacity()->>'state'='stop' then raise exception 'Capacidad detenida. El bloque sigue pendiente.'; end if;

  select * into strict captured from eva_sync.sync_runs
  where id=staging_run and company_id=j.company_id and source=b.source
    and status='validated' and stage_manifest is not null
  for update;

  case b.source
    when 'salesDetails' then loaded := eva_compact.load_sales_details(j.company_id,staging_run,b.date_from,b.date_to);
    when 'salesOrders' then loaded := eva_compact.load_sales_orders(j.company_id,staging_run,b.date_from,b.date_to);
    when 'fulfillments' then loaded := eva_compact.load_item_fulfillments(j.company_id,staging_run,b.date_from,b.date_to);
  end case;
  if not coalesce((loaded->>'reused')::boolean,false)
    and ((loaded->>'matched')::bigint is distinct from captured.expected_rows
      or (loaded->>'rows')::bigint is distinct from captured.expected_rows) then
    raise exception 'La conciliación del bloque no coincide con la captura.';
  end if;
  update eva_compact.historical_blocks
    set state='confirmed',run_id=staging_run,result=loaded where id=b.id;
  return loaded;
end $$;

create view eva_compact.historical_progress as
select j.id as job_id,j.company_id,j.paused,b.source,
  count(*) filter(where b.state in ('pending','confirmed')) as blocks,
  count(*) filter(where b.state='confirmed') as confirmed,
  coalesce(sum((b.result->>'rows')::bigint) filter(where b.state='confirmed'),0) as rows,
  min(b.date_from) filter(where b.state='pending') as next_date
from eva_compact.historical_jobs j join eva_compact.historical_blocks b on b.job_id=j.id
group by j.id,j.company_id,j.paused,b.source;

revoke all on eva_compact.historical_progress from public,anon,authenticated,service_role;
revoke all on function eva_compact.plan_history(uuid,date,date,integer),
  eva_compact.pause_history(uuid,boolean),eva_compact.next_history_block(uuid),
  eva_compact.split_history_block(bigint),eva_compact.confirm_history_block(bigint,uuid)
  from public,anon,authenticated,service_role;

commit;
