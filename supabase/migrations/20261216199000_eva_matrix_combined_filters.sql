begin;
do $patch$
declare
  original text := pg_get_functiondef('public.eva_commercial_matrix(uuid,text,text,integer,text)'::regprocedure);
  signature constant text := 'public.eva_commercial_matrix(c uuid, state text, search text, page integer, risk_filter text)';
  projection constant text := 'select x.internal_id id,x.name,commercial.score commercial,';
  customer constant text := 'select x.internal_id,coalesce(x.fields->>''Company Name'',x.fields->>''Name'',x.internal_id) name';
  matching constant text := 'select id,name,commercial,score from scored';
  condition constant text := 'where risk_filter is null or risk_filter=''Todos'' or risk_filter=case';
  ending constant text := 'else ''Seguimiento'' end';
  updated text;
begin
  if strpos(original,signature)=0 or strpos(original,projection)=0 or strpos(original,customer)=0
    or strpos(original,matching)=0 or strpos(original,condition)=0 or strpos(original,ending)=0 then
    raise exception 'Expected commercial matrix definition was not found';
  end if;
  updated:=replace(original,signature,'public.eva_commercial_matrix_filtered(c uuid, state text, search text, page integer, risk_filter text, opts jsonb)');
  updated:=replace(updated,customer,customer||$sql$,
    x.fields->>'Sales Rep' seller,x.fields->>'CAD Territory' route,x.fields->>'Customer Location' location
$sql$);
  updated:=replace(updated,projection,projection||$sql$
    x.seller,x.route,x.location,(f.metrics->>'confidence')::numeric evidence_weight,
    f.evaluated_at financial_date,f.metrics->>'reliability' reliability,
$sql$);
  updated:=replace(updated,matching,$sql$
    select id,name,commercial,score,seller,route,location,
      case when score is not null then evidence_weight end as confidence,
      case when score is not null then financial_date end as evaluated_at,
      case when score is not null then reliability end as reliability
    from scored
$sql$);
  updated:=replace(updated,condition,$sql$
    where (opts->>'seller' is null or strpos(lower(seller),lower(left(opts->>'seller',120)))>0)
      and (opts->>'route' is null or strpos(lower(route),lower(left(opts->>'route',120)))>0)
      and (opts->>'location' is null or strpos(lower(location),lower(left(opts->>'location',120)))>0)
      and (opts->>'commercialMin' is null or commercial >= (opts->>'commercialMin')::int)
      and (opts->>'commercialMax' is null or commercial <= (opts->>'commercialMax')::int)
      and (opts->>'scoreMin' is null or score >= (opts->>'scoreMin')::int)
      and (opts->>'scoreMax' is null or score <= (opts->>'scoreMax')::int)
      and (opts->>'confidenceMin' is null or (score is not null and evidence_weight >= (opts->>'confidenceMin')::int))
      and ($sql$||substring(condition from 7));
  execute replace(updated,ending,ending||')');
end
$patch$;

revoke all on function public.eva_commercial_matrix_filtered(uuid,text,text,integer,text,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.eva_commercial_matrix_filtered(uuid,text,text,integer,text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
