begin;
set local lock_timeout='4s';
-- Both exports use NetSuite wall time. Compare like with like, not import times.
create function private.eva_ns_wall(s text) returns timestamp language plpgsql stable set search_path='' as $$
begin
 if s ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ]' then return s::timestamp; end if;
 if s ~* '^[0-9]{1,2}/[0-9]{1,2}/[0-9]{4} [0-9]{1,2}:[0-9]{2} [ap]m$' then
  return to_timestamp(s,'MM/DD/YYYY HH12:MI AM')::timestamp;
 end if;
 return null;
exception when data_exception then return null;
end $$;
create function private.eva_customer_delta(f jsonb,p jsonb) returns jsonb language plpgsql stable set search_path='' as $$
declare modified timestamp:=private.eva_ns_wall(p->>'last_modified_at');
begin
 if modified is null or modified<private.eva_ns_wall(f->>'Last Modified')
   or not (p ?& array['customer_location','sales_rep','territory','is_inactive','status'])
   or coalesce(p->>'is_inactive','') not in ('Yes','No') then return f; end if;
 return f||jsonb_build_object('Customer Location',private.canonical_cad_location(p->>'customer_location'),
  'Sales Rep',p->>'sales_rep','CAD Territory',p->>'territory','Status',p->>'status',
  'Is Inactive',p->>'is_inactive','Last Modified',modified);
end $$;

-- Maintain the admitted customer population. EV-2871 also contains leads.
create function private.eva_project_customer() returns trigger language plpgsql security definer set search_path='' as $$
begin
 update public.customers x set fields=private.eva_customer_delta(x.fields,new.payload),updated_at=now()
 where x.company_id=new.company_id and x.internal_id=new.internal_id
 and x.fields is distinct from private.eva_customer_delta(x.fields,new.payload);
 return new;
end $$;
create trigger eva_project_customer after insert or update of payload on eva_sync.customers
 for each row execute function private.eva_project_customer();

-- An older interactive workbook must not overwrite more recent assignments.
create function private.eva_keep_customer_scope() returns trigger language plpgsql security definer set search_path='' as $$
declare p jsonb;
begin
 if pg_trigger_depth()>1 then return new; end if;
 if tg_op='UPDATE' and private.eva_ns_wall(old.fields->>'Last Modified')>
    coalesce(private.eva_ns_wall(new.fields->>'Last Modified'),'-infinity'::timestamp) then
    new.fields:=new.fields||jsonb_build_object('Last Modified',old.fields->'Last Modified','Sales Rep',old.fields->'Sales Rep',
      'CAD Territory',old.fields->'CAD Territory','Customer Location',old.fields->'Customer Location',
      'Is Inactive',old.fields->'Is Inactive','Status',old.fields->'Status');
 end if;
 select payload into p from eva_sync.customers where company_id=new.company_id and internal_id=new.internal_id;
 if found then new.fields:=private.eva_customer_delta(new.fields,p); end if;
 return new;
end $$;
revoke all on function private.eva_keep_customer_scope(),private.eva_project_customer(),private.eva_ns_wall(text),private.eva_customer_delta(jsonb,jsonb) from public,anon,authenticated;
update public.customers x set fields=private.eva_customer_delta(x.fields,s.payload),updated_at=now()
from eva_sync.customers s join public.companies co on co.id=s.company_id and co.netsuite_account='5616726'
where x.company_id=s.company_id and x.internal_id=s.internal_id
 and x.fields is distinct from private.eva_customer_delta(x.fields,s.payload);
create trigger eva_keep_customer_scope before insert or update of fields on public.customers for each row execute function private.eva_keep_customer_scope();

update eva_sync.sync_sources set interval_minutes=5 where source='customers' and search_id=2871 and interval_minutes>5;

do $patch$
declare orig text; ddl text;
begin
 orig:=pg_get_functiondef('private.eva_listing_match(jsonb,integer,text)'::regprocedure);
 ddl:=replace(orig,$a$(wanted='inactive')=(regexp_replace$a$,$b$(wanted='inactive')=case f->>'Is Inactive' when 'Yes' then true when 'No' then false else (regexp_replace$b$);
 ddl:=replace(ddl,$a$'inactivo-fd')))$a$,$b$'inactivo-fd')) end)$b$);
 if orig=ddl then raise exception 'status anchor';end if;
 execute ddl;
 orig:=pg_get_functiondef('public.eva_financial_revision(uuid)'::regprocedure);
 ddl:=replace(orig,'''customerBalances'',','''customers'',''customerBalances'',');
 if orig=ddl then raise exception 'revision anchor';end if;
 execute ddl;
 orig:=pg_get_functiondef('public.eva_midway_status(uuid,date,text)'::regprocedure);
 ddl:=replace(orig,'select upc,code,category,case','select upc,upper(btrim(code)) code,description,category,case');
 ddl:=replace(ddl,'payload->>''item_name'' code','upper(btrim(payload->>''item_name'')) code,payload->>''display_name'' label');
 ddl:=replace(ddl,$a$and bool_and(coalesce(i.barcode=m.barcode and m.barcode<>'',false))$a$,
 $b$and bool_and(coalesce((i.barcode=m.barcode and m.barcode<>'') or
    (i.code=m.code and m.code<>'' and i.item_id ~ '^[0-9]{1,18}$' and i.inactive='No'
     and (select count(*)=1 from items x where x.barcode=i.barcode and i.barcode<>'')
     and nullif(lower(regexp_replace(btrim(i.label),'[[:space:]]+',' ','g')),'')=
         lower(regexp_replace(btrim(m.description),'[[:space:]]+',' ','g'))
     and not exists(select from master other where other.upc<>m.upc and other.barcode=i.barcode and i.barcode<>'')),false))$b$);
 if strpos(ddl,'i.label')=0 or strpos(ddl,'description,category')=0 then raise exception 'identity anchor';end if;
 execute ddl;
end $patch$;
commit;
