begin;
set local lock_timeout='2s';

create function private.eva_settlement_amount(raw text)
returns numeric language sql immutable strict set search_path='' as $$
  select case when
    btrim(raw) ~ '^[+-]?([0-9]+(\.[0-9]{1,2})?|[0-9]{1,3}(,[0-9]{3})+(\.[0-9]{1,2})?|\.[0-9]{1,2})$'
    and replace(btrim(raw),',','') ~ '^[+-]?([0-9]{1,14}(\.[0-9]{1,2})?|\.[0-9]{1,2})$'
    then replace(btrim(raw),',','')::numeric end
$$;
revoke all on function private.eva_settlement_amount(text) from public,anon,authenticated,service_role;

create table private.eva_settlement_decimal_rollback(definition text not null);
alter table private.eva_settlement_decimal_rollback enable row level security;
revoke all on private.eva_settlement_decimal_rollback from public,anon,authenticated,service_role;

do $patch$
declare
  original text:=pg_get_functiondef('private.eva_verified_invoice_settlements(uuid,text,date,date)'::regprocedure);
  invoice text:=$old$case when i.payload->>'amount' ~ '^[0-9]{1,14}(\.[0-9]{1,2})?$' then (i.payload->>'amount')::numeric end$old$;
  applied text:=$old$case when a.payload->>'applied_amount' ~ '^[0-9]{1,14}(\.[0-9]{1,2})?$' then (a.payload->>'applied_amount')::numeric end$old$;
begin
  if strpos(original,invoice)=0 or strpos(original,applied)=0 then
    raise exception 'Expected original invoice and application decimal validators';
  end if;
  insert into private.eva_settlement_decimal_rollback values(original);
  execute replace(replace(original,invoice,'private.eva_settlement_amount(i.payload->>''amount'')'),
    applied,'private.eva_settlement_amount(a.payload->>''applied_amount'')');
end
$patch$;
commit;
