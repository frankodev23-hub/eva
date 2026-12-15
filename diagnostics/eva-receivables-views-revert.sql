begin;
drop function public.eva_receivables_notices(uuid,boolean);
drop function public.eva_receivables_delivery_plan(uuid,date);
drop function public.eva_receivables_portfolio(uuid);
do $$
declare saved record;
begin
  select * into saved from private.eva_receivables_notice_encoding_rollback;
  if found then
    if pg_get_functiondef('public.record_driver_delivery(uuid,date,text,text,text,text,numeric,text,boolean,boolean,text,text,text)'::regprocedure)<>saved.installed then
      raise exception 'El productor de avisos cambió después de la instalación. Revisa la reversión.';
    end if;
    execute saved.original;
  end if;
end $$;
drop table private.eva_receivables_notice_encoding_rollback;
notify pgrst,'reload schema';
commit;
