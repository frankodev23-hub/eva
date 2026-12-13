\set ON_ERROR_STOP on
begin;
create temp table eva_200_context as
select b.company_id, m.user_id as owner_user
from (select distinct company_id from eva_compact.import_blocks where source='salesDetails') b
join public.company_members m on m.company_id=b.company_id and m.active
join public.company_roles r on (r.company_id,r.id)=(m.company_id,m.role_id)
where r.access_level='owner'
limit 1;

do $$
declare c record; s jsonb; page jsonb; legacy_count bigint; legacy_amount numeric; foreign_result jsonb;
        seller_checks integer:=0; credit_report jsonb; changed_month date; step_result jsonb;
        receivables jsonb; fixture jsonb:='{"customers":[{"name":"__EVA_TEST_ONLY__","location":"Fixture","seller":"Fixture","route":"","invoices":[{"id":"fixture","number":"fixture","balance":12345,"daysOpen":"1","created":"2026-12-01","due":"2026-12-31"}]}],"missing":0}';
begin
 select * into strict c from eva_200_context;
 if current_setting('cron.launch_active_jobs',true) is distinct from 'off' then raise exception 'Requires an isolated scheduler'; end if;
 if (select count(*) from eva_compact.reporting_indexed_months where company_id=c.company_id and month_start between '2025-01-01' and '2026-12-01')<>24 then
   raise exception 'Warm the 24 months before running the range test';
 end if;

 perform set_config('request.jwt.claim.sub',c.owner_user::text,true);
 s:=public.eva_sales_summary(c.company_id,'2025-01-01','2026-12-09','2025-01-01','2026-12-09','{}');
 page:=public.eva_sales_page(c.company_id,'2025-01-01','2026-12-09','{}','date-desc',0);
 select count(*),coalesce(sum((item->>'amount')::numeric),0) into legacy_count,legacy_amount
 from jsonb_array_elements(public.read_eva_sales_reporting(c.company_id,'2025-01-01','2026-12-09')->'months') m
 cross join lateral jsonb_array_elements(m->'invoices') item
 where (item->>'date')::date between date '2025-01-01' and date '2026-12-09';
 if (s->>'count')::bigint<>legacy_count or (s->>'total')::numeric<>legacy_amount then
   raise exception 'Sales totals differ from previously authorized reporting';
 end if;
 if jsonb_array_length(page)<>least(25,legacy_count) or jsonb_array_length(s->'pending')=0 then
   raise exception 'Incorrect first page or missing partial coverage warning';
 end if;
 if (select count(distinct x->>'id') from jsonb_array_elements(page) x)<>jsonb_array_length(page) then
   raise exception 'Duplicates on first page';
 end if;
 if exists(select from eva_compact.reporting_invoice_rows r where r.company_id=c.company_id
   group by r.document_id having count(*)>1) then
   raise exception 'Duplicate compact document IDs in the prepared range';
 end if;
 if jsonb_array_length(public.eva_sales_page(c.company_id,'2025-01-01','2026-12-09',jsonb_build_object('query','__NO_MATCH_EVA_200__'),'date-desc',0))<>0 then
   raise exception 'Search filter not respected';
 end if;
 if jsonb_array_length(public.eva_sales_page(c.company_id,'2020-01-01','2024-12-31','{}','date-desc',0))<>0 then
   raise exception 'Historical cutoff not respected';
 end if;
 if exists(
   select 1 from public.company_members m where m.company_id=c.company_id and m.active and m.sales_rep is not null
 ) then
   for c in select m.company_id,m.user_id,private.followup_name_key(m.sales_rep) seller
     from public.company_members m join eva_200_context x using(company_id)
     where m.active and nullif(btrim(m.sales_rep),'') is not null
   loop
     perform set_config('request.jwt.claim.sub',c.user_id::text,true);
     if private.field_workspace(c.company_id)='seller' then
       seller_checks:=seller_checks+1;
       page:=public.eva_sales_page(c.company_id,'2025-01-01','2026-12-09','{}','date-desc',0);
       if exists(select from jsonb_array_elements(page) x where private.followup_name_key(x->>'seller')<>c.seller) then
         raise exception 'Seller scope expanded';
       end if;
     end if;
   end loop;
 end if;

 select * into strict c from eva_200_context;
 perform set_config('request.jwt.claim.sub',c.owner_user::text,true);
 credit_report:=public.credit_month_report(c.company_id,date '2026-11-01',null);
 if jsonb_typeof(credit_report->'rows') is distinct from 'array' then
   raise exception 'Credit report did not return an array';
 end if;
 raise notice 'Credit report smoke test: % rows, % GNA',jsonb_array_length(credit_report->'rows'),
   (select count(*) from jsonb_array_elements(credit_report->'rows') i where i->>'category'='GNA');
 update public.receivables_snapshots v set payload=fixture, updated_at=clock_timestamp()
 where v.company_id=c.company_id and v.user_id=c.owner_user and v.scope='business';
 if not found then
   insert into public.receivables_snapshots(company_id,user_id,scope,payload,updated_at)
   values(c.company_id,c.owner_user,'business',fixture,clock_timestamp());
 end if;
 receivables:=public.load_receivables_snapshot(c.company_id);
 if (receivables#>>'{customers,0,invoices,0,balance}')::numeric is distinct from 12345 then
   raise exception 'Receivables fixture balance differs';
 end if;
 insert into public.credit_report_seed(company_id,report_month,row_key,category,cells)
 values(c.company_id,date '2026-11-01','gna-0048','GNA','["000000000001","Synthetic GNA",2,"PIEZAS","TEST","12/27",50,100]')
 on conflict(company_id,report_month,row_key) do update set cells=excluded.cells;
 credit_report:=public.credit_month_report(c.company_id,date '2026-11-01',null);
 if not exists(select from jsonb_array_elements(credit_report->'rows') r
   where r->>'key'='gna-0048' and r->>'category'='GNA'
     and (r#>>'{cells,2}')::numeric=2 and (r#>>'{cells,8}')::numeric=100) then
   raise exception 'GNA fixture lost quantity or claim amount';
 end if;
 raise notice 'Synthetic receivables and GNA quantity/amount checks passed';
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
 foreign_result := public.eva_sales_summary(c.company_id,'2025-01-01','2026-12-09','2025-01-01','2026-12-09','{}');
 if (foreign_result->>'count')::bigint<>0 then raise exception 'Unauthorized report returned rows'; end if;
 update eva_compact.import_blocks b set committed_at=clock_timestamp()
 where (b.company_id,b.source,b.date_from,b.date_to)=(
   select k.company_id,k.source,k.date_from,k.date_to
   from eva_compact.import_blocks k where k.company_id=c.company_id and k.source='salesDetails'
     and date_trunc('month',k.date_from::timestamp)=date_trunc('month',k.date_to::timestamp)
   order by k.date_to desc limit 1)
 returning date_trunc('month',b.date_from::timestamp)::date into changed_month;
 step_result:=eva_compact.prepare_next_eva_report();
 if step_result->>'status' not in ('progress','completed') or (step_result->>'month')::date is distinct from changed_month then
   raise exception 'Report invalidation did not select the changed month';
 end if;
 raise notice 'Historical totals, filters, pagination, cutoff and role scopes passed. Compared count=% cents=%; sellers checked=%',legacy_count,legacy_amount,seller_checks;
end $$;
rollback;
