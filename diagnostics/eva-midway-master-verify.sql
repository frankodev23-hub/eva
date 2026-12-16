begin read only;
set local statement_timeout='8s';
do $verify$
declare c uuid;
begin
 select id into strict c from public.companies where netsuite_account='5616726' and lower(btrim(name))='cad import inc';
 if not has_function_privilege('authenticated','public.eva_midway_status(uuid,date,text)','execute')
 or has_function_privilege('anon','public.eva_midway_status(uuid,date,text)','execute')
 or not (select relrowsecurity from pg_class where oid='public.credit_midway_products'::regclass)
 or not exists(select from pg_policy where polrelid='public.credit_midway_products'::regclass and polname='credit_midway_catalog_read')
 or strpos(pg_get_functiondef('public.eva_midway_status(uuid,date,text)'::regprocedure),'private.can_manage_credit_products(c) is not true')=0
 or strpos(pg_get_functiondef('private.credit_report_rows(uuid,date)'::regprocedure),'r.cells->>-1')=0
 or strpos(pg_get_functiondef('public.credit_month_report(uuid,date,text)'::regprocedure),'jsonb_array_length(row->''cells'')=8')=0
 then raise exception 'Check catalog permissions and report migrations'; end if;
 if exists(select from public.credit_midway_products where company_id=c group by ltrim(btrim(upc),'0') having count(*)>1)
 or exists(select from public.credit_midway_products where company_id=c group by upper(btrim(code)) having count(*)>1)
 then raise exception 'Review duplicate Midway identifiers'; end if;
 if not (select count(*) filter(where category='Mix')>=75 and count(*) filter(where category='GNA')>=37
   from public.credit_midway_products where company_id=c and fixed_report_price and price>0)
 then raise exception 'Incomplete fixed price catalog'; end if;
end $verify$;
select category,count(*) products,count(distinct upc) upcs,count(*) filter(where fixed_report_price and price>0) fixed_prices
from public.credit_midway_products m join public.companies c on c.id=m.company_id
where c.netsuite_account='5616726' and lower(btrim(c.name))='cad import inc'
group by category;
rollback;
