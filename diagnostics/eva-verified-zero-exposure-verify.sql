do $verify$
begin
 if has_function_privilege('authenticated','private.eva_verified_zero_exposure(uuid,text,uuid,timestamptz)','execute')
  or has_function_privilege('anon','private.eva_score_zero_base(jsonb,integer,boolean)','execute')
  or private.eva_score_zero_base('{"open":null,"verified":true,"fresh":true}'::jsonb,4,true)->>'open' is not null
  or private.eva_score_zero_base('{"open":null,"verified":true,"fresh":true}'::jsonb,5,false)->>'open' is not null
  or private.eva_score_zero_base('{"open":30,"verified":true,"fresh":true}'::jsonb,5,true)->>'open' is distinct from '30'
  or private.eva_score_zero_base('{"open":null,"verified":true,"fresh":true}'::jsonb,5,true)->>'open' is distinct from '0'
  or strpos(pg_get_functiondef('public.eva_score_v2_step(uuid,uuid,integer)'::regprocedure),'zero-decimal-v1')=0
 then raise exception 'Zero balance score verification failed'; end if;
end
$verify$;
