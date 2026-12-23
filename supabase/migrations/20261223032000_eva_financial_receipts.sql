begin;
set local lock_timeout='4s';
-- Incremental runs carry a receipt even when a row did not change.
-- Never let an identical receipt impersonate a payment or document change.
do $install$
declare orig text; ddl text;
begin
 orig:=pg_get_functiondef('eva_sync.ev_incremental_load_before_open_refresh(uuid,text,uuid)'::regprocedure);
 ddl:=replace(orig,'payload=excluded.payload,updated_at=now() where t.payload is distinct',
 'payload=excluded.payload,updated_at=case when t.payload is distinct from excluded.payload then now() else t.updated_at end where t.payload is distinct');
 if orig=ddl then raise exception 'Unexpected incremental loader'; end if;
 execute ddl;
 -- No stale run is relabeled as current. Supply the observation date even
 -- when staging retention has removed evidence of the latest cut.
 orig:=pg_get_functiondef('private.eva_search_fields(uuid,text,jsonb)'::regprocedure);
 ddl:=replace(orig,$a$'evaBalanceObserved',v->'published'$a$,
 $b$'evaBalanceObserved',coalesce(v->>'published',v->>'observed'),'evaBalanceCurrency',v->>'currency'$b$);
 if orig=ddl then raise exception 'Unexpected search projection'; end if;
 execute ddl;
 -- Reuse the exact coverage delta already computed and verified by the RPC.
 orig:=replace(pg_get_functiondef('public.eva_inventory_publish_complete(uuid,uuid,uuid,timestamptz,integer,text,jsonb)'::regprocedure),chr(13),'');
 if strpos(orig,'  delete from private.eva_inventory_coverage v')=0 or
    strpos(orig,'  insert into private.eva_inventory_capture_archive values')<=strpos(orig,'  delete from private.eva_inventory_coverage v')
 then raise exception 'Unexpected inventory coverage'; end if;
 ddl:=substring(orig for strpos(orig,'  delete from private.eva_inventory_coverage v')-1)||$coverage$
  if jsonb_array_length(delta)>0 then
    delete from private.eva_inventory_coverage v using jsonb_array_elements(delta) d
    where d->>2 is null and (v.company_id,v.item_id,v.location_id)=(c,d->>0,d->>1);
    insert into private.eva_inventory_coverage as v(company_id,item_id,location_id,fingerprint)
      select c,d->>0,d->>1,decode(d->>2,'hex') from jsonb_array_elements(delta) d where d->>2 is not null
      on conflict(company_id,item_id,location_id) do update set fingerprint=excluded.fingerprint;
  end if;
$coverage$||substring(orig from strpos(orig,'  insert into private.eva_inventory_capture_archive values'));
 execute ddl;
end $install$;

-- Compact Sales Details does not publish to eva_sync.publication_history.
-- Retry only drafts already waiting for corroboration, after a committed cut.
create function private.eva_retry_sales_links() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from private.eva_cm_links where company_id=new.company_id and state='review') then
   perform private.eva_match_pending_cm(new.company_id,new.run_id);
 end if;
 return new;
end $$;
revoke all on function private.eva_retry_sales_links() from public,anon,authenticated;
create index eva_review_links_by_company on private.eva_cm_links(company_id) where state='review';
create trigger eva_retry_compact_cm after insert or update of run_id on eva_compact.sales_live_checkpoint
 for each row execute function private.eva_retry_sales_links();
commit;
