do $$
begin
  if to_regprocedure('public.eva_commercial_read(uuid,text[])') is null
     or to_regclass('private.eva_intelligence_snapshots') is null
     or to_regprocedure('private.eva_route_comment_read(uuid,date,text,text,text,text)') is null
     or to_regclass('private.eva_route_comments') is null
     or to_regprocedure('private.company_access(uuid)') is null
     or to_regprocedure('public.eva_document_print_detail(uuid,text,text,text,text)') is null then
    raise exception 'Missing required production dependency';
  end if;
end $$;
