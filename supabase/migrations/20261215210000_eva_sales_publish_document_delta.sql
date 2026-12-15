begin;
set local lock_timeout='2s';

do $$
begin
  if not pg_try_advisory_xact_lock(816203001) then raise exception 'Commercial publication in progress'; end if;
end $$;

create table private.eva_sales_publish_delta_rollback(signature text primary key,definition text not null);
revoke all on private.eva_sales_publish_delta_rollback from public,anon,authenticated,service_role;
insert into private.eva_sales_publish_delta_rollback
select signature,pg_get_functiondef(signature::regprocedure) from unnest(array[
  'eva_compact.apply_staged_sales(uuid,uuid,date,date,boolean,timestamptz,boolean)',
  'public.eva_sales_live_publish(uuid,uuid,uuid,date,timestamptz,uuid[])'
]) signature;

do $install$
declare original text; patched text;
begin
  original:=pg_get_functiondef('eva_compact.read_eva_compact_invoices(uuid,date,date)'::regprocedure);
  patched:=replace(original,'eva_compact.read_eva_compact_invoices(target_company uuid, first_day date, last_day date)',
    'eva_compact.read_eva_compact_invoice_delta(target_company uuid, first_day date, last_day date, document_ids bigint[])');
  if patched=original then raise exception 'Unexpected compact reader signature'; end if;
  original:=patched;
  patched:=replace(original,'where h.company_id = target_company and h.transaction_date = d.id',
    'where h.company_id = target_company and h.transaction_date = d.id and h.doc = any(document_ids)');
  if patched=original then raise exception 'Unexpected compact reader candidate selection'; end if;
  execute patched;

  select definition into strict original from private.eva_sales_publish_delta_rollback
    where signature='eva_compact.apply_staged_sales(uuid,uuid,date,date,boolean,timestamptz,boolean)';
  patched:=replace(original,'  months date[];','  months date[];'||chr(10)||'  changed_ids bigint[];');
  if patched=original then raise exception 'Unexpected staging apply declarations'; end if;
  original:=patched;
  patched:=replace(original,'  select count(*) into documents from pg_temp.ev_sales_documents;',
    $$  if commercial then
    analyze pg_temp.ev_sales_documents;
    analyze pg_temp.ev_load_rows;
  end if;
  select count(*) into documents from pg_temp.ev_sales_documents;$$);
  if patched=original then raise exception 'Unexpected staging document count'; end if;
  original:=patched;
  patched:=replace(original,'  drop table pg_temp.ev_load_rows,pg_temp.ev_sales_documents;',
    $$  if commercial then select array_agg(doc) into changed_ids from pg_temp.ev_sales_documents; end if;
  drop table pg_temp.ev_load_rows,pg_temp.ev_sales_documents;$$);
  if patched=original then raise exception 'Unexpected staging apply cleanup'; end if;
  original:=patched;
  patched:=replace(original,$$'capacity',eva_compact.capacity(),'provisional',true);$$,
    $$'capacity',eva_compact.capacity(),'provisional',true)
    || case when commercial then jsonb_build_object('_changed_ids',coalesce(to_jsonb(changed_ids),'[]'::jsonb)) else '{}'::jsonb end;$$);
  if patched=original then raise exception 'Unexpected staging apply result'; end if;
  execute patched;
end $install$;

revoke all on function eva_compact.read_eva_compact_invoice_delta(uuid,date,date,bigint[]) from public,anon,authenticated,service_role;

create function eva_compact.refresh_sales_document_delta(c uuid,affected date[],months date[],document_ids bigint[])
returns void language plpgsql set search_path='' as $$
declare
  m date;
  month_end date;
  stamp timestamptz := clock_timestamp();
  blocks bigint;
  last_block timestamptz;
  previous timestamptz;
begin
  for m in select distinct unnest(months) order by 1 loop
    perform pg_advisory_xact_lock(hashtextextended(c::text||':'||m::text,46000));
    month_end:=(m+interval '1 month - 1 day')::date;
    select count(*),max(b.committed_at) into blocks,last_block
      from eva_compact.import_blocks b where b.company_id=c and b.source='salesDetails'
      and b.date_from<=month_end and b.date_to>=m;
    select i.built_at into previous from eva_compact.reporting_indexed_months i
      join eva_compact.sales_reporting_months s using(company_id,month_start)
      where (i.company_id,i.month_start)=(c,m) and i.built_at=s.built_at
      and s.block_count=blocks and s.last_block_at is not distinct from last_block;
    if previous is null then
      -- A partial index has no complete baseline. Reuse the existing complete rebuild.
      perform eva_compact.refresh_sales_live_index(c,affected,array[m]);
      continue;
    end if;

    delete from eva_compact.reporting_invoice_rows i
      where (i.company_id,i.month_start)=(c,m) and i.document_id=any(document_ids::text[]);
    insert into eva_compact.reporting_invoice_rows
    select c,m,(invoice->>'date')::date,invoice->>'id',invoice
    from eva_compact.read_eva_compact_invoice_delta(c,m,month_end,document_ids) a
    cross join lateral jsonb_array_elements(a.invoices) invoice where a.source='compact';

    -- Keep the legacy snapshot and the indexed generation on the same transaction.
    update eva_compact.sales_reporting_months s
      set invoices=(select coalesce(jsonb_agg(i.invoice order by i.sale_day,i.document_id),'[]'::jsonb)
        from eva_compact.reporting_invoice_rows i where (i.company_id,i.month_start)=(c,m)),built_at=stamp
      where (s.company_id,s.month_start)=(c,m);
    update eva_compact.reporting_indexed_months i set built_at=stamp where (i.company_id,i.month_start)=(c,m);
    delete from eva_compact.sales_reporting_chunks s where (s.company_id,s.month_start)=(c,m);

    if exists(select from eva_compact.kpi_typed_month t where (t.company_id,t.month_start,t.built_at)=(c,m,previous)) then
      delete from eva_compact.kpi_typed_invoice t
        where (t.company_id,t.month_start)=(c,m) and t.document_id=any(document_ids::text[]);
      insert into eva_compact.kpi_typed_invoice
      select c,m,i.sale_day,i.document_id,i.invoice->>'number',(i.invoice->>'amount')::numeric,
        i.invoice->>'customer',i.invoice->>'seller',private.followup_name_key(i.invoice->>'seller'),
        i.invoice->>'location',btrim(i.invoice->>'route'),lower(btrim(i.invoice->>'paymentMethod'))
      from eva_compact.reporting_invoice_rows i
      where (i.company_id,i.month_start)=(c,m) and i.document_id=any(document_ids::text[]);
      update eva_compact.kpi_typed_month t set built_at=stamp where (t.company_id,t.month_start)=(c,m);
    else
      perform eva_compact.kpi_project_month(c,m,stamp);
    end if;
  end loop;
end $$;
revoke all on function eva_compact.refresh_sales_document_delta(uuid,date[],date[],bigint[]) from public,anon,authenticated,service_role;

do $install$
declare original text; patched text;
begin
  select definition into strict original from private.eva_sales_publish_delta_rollback
    where signature='public.eva_sales_live_publish(uuid,uuid,uuid,date,timestamptz,uuid[])';
  patched:=replace(original,'perform eva_compact.refresh_sales_live_index(target_company,',
    $$perform eva_compact.refresh_sales_document_delta(target_company,$$);
  patched:=replace(patched,
    $$where i.company_id=target_company and i.month_start=date_trunc('month',observed_day::timestamp)::date)));$$,
    $$where i.company_id=target_company and i.month_start=date_trunc('month',observed_day::timestamp)::date)),
    array(select v::bigint from jsonb_array_elements_text(output->'_changed_ids') v));$$);
  if strpos(patched,$$output->'_changed_ids'$$)=0 or patched=original then
    raise exception 'Unexpected live publisher refresh arguments';
  end if;
  patched:=replace(patched,'return output;',$$return output-'_changed_ids';$$);
  execute patched;
end $install$;
notify pgrst,'reload schema';
commit;
