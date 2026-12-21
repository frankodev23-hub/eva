-- Only read checks. Run as database operator in an isolated transaction.
begin;
do $test$
declare m record;
begin
 for m in select distinct on (r.access_level,private.role_assignment(r.name)) u.user_id,u.company_id,r.access_level
 from public.company_members u join public.company_roles r on r.id=u.role_id and r.company_id=u.company_id
 where u.active loop
 perform set_config('request.jwt.claim.sub',m.user_id::text,true);
 if exists(select from public.credit_customer_choices(m.company_id,'ma',0) q where
   not private.can_manage_credit_products(m.company_id) or not private.eva_client_access(m.company_id,q.internal_id))
 then raise exception 'customer access failure'; end if;
 if exists(select from public.eva_credit_items(m.company_id,array['14554'],'28-0079','{}') p where
  not private.can_manage_credit_products(m.company_id) or ((p.item->>'verified'='true' or p.item->>'purchase' is not null) and not private.eva_client_access(m.company_id,'14554')))
 then raise exception 'item scope failure'; end if;
 end loop;
 if exists(select from public.credit_customer_choices(gen_random_uuid(),'ma',0))
 or has_function_privilege('anon','public.eva_credit_items(uuid,text[],text,text[])','execute')
 or has_function_privilege('authenticated','eva_demo_reads.eva_credit_items(uuid,uuid,text[],text,text[])','execute')
 then raise exception 'access failure'; end if;
end $test$;
select count(*) from (select distinct r.access_level,private.role_assignment(r.name) from public.company_members u join public.company_roles r on r.id=u.role_id where u.active) q;
rollback;
