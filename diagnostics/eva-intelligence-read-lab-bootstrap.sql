create schema private;
create schema auth;
create schema eva_compact;
create table public.companies(id uuid primary key,netsuite_account text default '5616726');
create table public.customers(company_id uuid,internal_id text,location_key text,sales_rep_key text,fields jsonb default '{}',
  primary key(company_id,internal_id));
create table eva_compact.reporting_invoice_rows(company_id uuid,document_id text,sale_day date,invoice jsonb);
create table eva_compact.sales_details_header(company_id uuid,doc bigint,customer_id bigint,currency integer);
create table eva_compact.dictionary(company_id uuid,id integer,value text);
create table eva_compact.sales_reporting_months(company_id uuid,month_start date,block_count integer);
create index on eva_compact.sales_details_header(company_id,doc);
create index on eva_compact.reporting_invoice_rows(company_id,sale_day);
create function auth.uid() returns uuid language sql stable
as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create function private.eva_employee_permissions(c uuid,u uuid)
returns table(workspace text,access_level text) language sql stable as $$
  select case right(u::text,1) when '1' then 'driver' when '2' then 'seller' else 'management' end,
    case right(u::text,1) when '3' then 'owner' else 'member' end
  where c='00000000-0000-4000-8000-000000000110' and u is not null
$$;
create function private.eva_employee_customer_keys(c uuid,u uuid,loc text,rep text)
returns boolean language sql stable as $$
  select exists(select from private.eva_employee_permissions(c,u) p
    where p.workspace='management' or (p.workspace='seller' and loc='NJ' and rep='rep'))
$$;
