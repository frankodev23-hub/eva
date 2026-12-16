-- Load into the diagnostic session. Use a validated, immutable document
-- manifest as input. The cursor must come from the last committed block.
create or replace function pg_temp.eva_next_sales_document_block(
  documents jsonb, after_document bigint, previous_budget integer,
  previous_lines integer, previous_duration_ms integer
)
returns table(first_document bigint,last_document bigint,document_count integer,line_count bigint,
              line_budget integer,oversized boolean)
language sql immutable set search_path='' as $$
  with budget as (
    select case
      when previous_lines>0 and previous_duration_ms>0 then greatest(100,least(6000,
        floor(previous_lines::numeric*4000/previous_duration_ms),
        greatest(100,coalesce(previous_budget,3000))::numeric*2))::integer
      else 3000 end cap
  ), ordered as (
    select document_id,lines,row_number() over(order by document_id) ordinal,
           sum(lines) over(order by document_id rows unbounded preceding) through_lines
    from jsonb_to_recordset(documents) as d(document_id bigint,lines integer)
    where document_id>coalesce(after_document,0)
  ), chosen as (
    select document_id,lines from ordered cross join budget
    where through_lines<=cap or ordinal=1
  )
  select min(document_id),max(document_id),count(document_id)::integer,coalesce(sum(lines),0),budget.cap,
         coalesce(sum(lines)>budget.cap,false)
  from budget left join chosen on true
  group by budget.cap;
$$;
