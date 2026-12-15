begin;
set local lock_timeout='2s';
create table private.eva_operational_edit_rollback(signature text primary key, definition text not null);
revoke all on private.eva_operational_edit_rollback from public,anon,authenticated,service_role;
insert into private.eva_operational_edit_rollback values
 ('public.accept_company_invitation(uuid)',pg_get_functiondef('public.accept_company_invitation(uuid)'::regprocedure));

create table private.eva_invitation_location_receipts(
 company_id uuid not null,user_id uuid not null,role_id uuid not null,
 intended_primary text,intended_additional text[] not null,accepted_at timestamptz not null default clock_timestamp(),
 primary key(company_id,user_id,accepted_at)
);
revoke all on private.eva_invitation_location_receipts from public,anon,authenticated,service_role;

create or replace function public.accept_company_invitation(target_company uuid)
returns void language plpgsql security definer set search_path='' as $$
declare
 account_email text := private.verified_email();
 invitation public.company_invitations%rowtype;
 driver boolean;
begin
 if account_email is null then raise exception 'Verifica el correo al que se dirigió la invitación.'; end if;
 if not exists(select from auth.users where id=auth.uid() and nullif(encrypted_password,'') is not null for update) then
   raise exception 'Establece primero la contraseña de tu cuenta.';
 end if;
 perform 1 from public.companies where id=target_company for update;
 select i.* into invitation from public.company_invitations i
  where i.company_id=target_company and i.email=account_email and i.expires_at>now() for update;
 if not found then
  if exists(select from public.company_members m where (m.company_id,m.user_id)=(target_company,auth.uid()) and m.active) then return; end if;
  raise exception 'La invitación ya no está disponible.';
 end if;
 select private.role_assignment(r.name)='driver' into strict driver
 from public.company_roles r where (r.company_id,r.id)=(invitation.company_id,invitation.role_id);
 insert into public.company_members(company_id,user_id,email,role_id,department_id,customer_location,sales_rep,operational_roles,additional_role_ids,additional_locations)
 values(invitation.company_id,auth.uid(),account_email,invitation.role_id,invitation.department_id,
  case when not driver then invitation.customer_location end,invitation.sales_rep,
  coalesce(invitation.operational_roles,'{}'),coalesce(invitation.additional_role_ids,'{}'),coalesce(invitation.additional_locations,'{}'))
 on conflict (company_id,user_id) do nothing;
 if not found then raise exception 'Esta cuenta ya tiene una membresía. Solicita ayuda a Administración.'; end if;
 -- Copy the locked invitation explicitly after insert-side role and driver binding triggers.
 update public.company_members m
 set additional_locations=case when driver and nullif(btrim(invitation.customer_location),'') is not null
      then array_append(coalesce(invitation.additional_locations,'{}'),invitation.customer_location)
      else coalesce(invitation.additional_locations,'{}') end
 where (m.company_id,m.user_id)=(target_company,auth.uid());
 insert into private.eva_invitation_location_receipts(company_id,user_id,role_id,intended_primary,intended_additional)
 values(target_company,auth.uid(),invitation.role_id,invitation.customer_location,coalesce(invitation.additional_locations,'{}'));
 delete from public.company_invitations i where (i.company_id,i.email)=(target_company,account_email);
end $$;

alter table public.driver_delivery_results add column if not exists payment_reference text;
create table private.eva_delivery_edit_history(
 company_id uuid not null,request_id uuid not null,editor uuid not null,
 day date not null,sheet_id text not null,row_key text not null,
 changed_at timestamptz not null default clock_timestamp(),
 reason text not null, before_values jsonb not null, after_values jsonb not null,
 previous_receipt bytea,
 primary key(company_id,editor,request_id)
);
revoke all on private.eva_delivery_edit_history from public,anon,authenticated,service_role;

create function public.eva_delivery_edit_state(c uuid,d date,s text,r text)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('updated_at',x.updated_at,'reference',x.payment_reference,
  'editable',d=(now() at time zone 'America/New_York')::date)
 from public.driver_delivery_results x
 where (x.company_id,x.delivery_day,x.sheet_id,x.row_key,x.driver_id)=(c,d,s,r,auth.uid())
  and exists(select from public.driver_delivery_stops(c,d) p where (p.sheet_id,p.row_key,p.invoice)=(s,r,x.invoice))
$$;

create function public.eva_edit_driver_delivery(c uuid,d date,s text,r text,expected timestamptz,patch jsonb,request_id uuid)
returns integer language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare
 old_row public.driver_delivery_results%rowtype; new_row public.driver_delivery_results%rowtype;
 p text:=patch->>'payment'; state text:=patch->>'outcome'; memo text:=coalesce(patch->>'notes','');
 reason text:=btrim(coalesce(patch->>'reason','')); ref text:=nullif(btrim(patch->>'reference'),'');
 paid numeric; content bytea; customer text; followup uuid; sent integer; prior integer;
begin
 if d is distinct from (now() at time zone 'America/New_York')::date then
   raise exception 'Solo se pueden corregir entregas propias del día operativo en curso.' using errcode='42501';
 end if;
 if state is null or state not in ('delivered','partial','failed') or p is null
    or p not in ('pending','unpaid','cash','check','transfer','invoice','other')
    or length(memo)>2000 or length(ref)>200 or length(reason) not between 3 and 500 then
   raise exception 'Revisa el estado, cobro y motivo de la corrección.' using errcode='23514';
 end if;
 paid:=case when p not in ('pending','unpaid') then (patch->>'amount')::numeric end;
 if p not in ('pending','unpaid') and (paid is null or paid<=0 or paid>9999999999.99 or round(paid,2)<>paid) then
   raise exception 'Importe de cobro no válido.' using errcode='23514';
 end if;
 if patch->>'attachment' is not null then
   if length(patch->>'attachment')>1398104 or coalesce(patch->>'attachment_type','') not in ('image/jpeg','image/png','application/pdf')
      or length(btrim(coalesce(patch->>'attachment_name',''))) not between 1 and 160 then
     raise exception 'Comprobante no válido.' using errcode='23514';
   end if;
   content:=decode(patch->>'attachment','base64');
   if octet_length(content) not between 1 and 1048576 or
      not (case patch->>'attachment_type'
        when 'image/jpeg' then substring(content from 1 for 3)=decode('ffd8ff','hex')
        when 'image/png' then substring(content from 1 for 8)=decode('89504e470d0a1a0a','hex')
        else substring(content from 1 for 5)=decode('255044462d','hex') end)
   then raise exception 'El comprobante no coincide con su formato.' using errcode='23514'; end if;
 end if;
 perform 1 from public.billing_route_folders f where f.company_id=c and f.id in (
   select sh.id from private.delivery_sheets sh where sh.company_id=c and sh.route_day=d and sh.sheet->>'id'=s
 ) for update;
 select x.* into old_row from public.driver_delivery_results x
  where (x.company_id,x.delivery_day,x.sheet_id,x.row_key,x.driver_id)=(c,d,s,r,auth.uid()) for update;
 if not found or not exists(select from public.driver_delivery_stops(c,d) t where (t.sheet_id,t.row_key,t.invoice)=(s,r,old_row.invoice)) then
   raise exception 'Esta entrega no pertenece a una parada propia vigente.' using errcode='42501';
 end if;
 prior:=private.eva_claim_event(c,request_id,jsonb_build_array('driver_delivery_edit',d,s,r,expected,patch));
 if prior is not null then return prior; end if;
 if old_row.updated_at is distinct from expected then
   raise exception 'La entrega cambió. Vuelve a abrirla antes de guardar.' using errcode='40001';
 end if;
 if (old_row.outcome,old_row.payment,old_row.amount,old_row.notes,old_row.payment_reference) is not distinct from (state,p,paid,memo,ref)
    and (content is null or (content,patch->>'attachment_type',patch->>'attachment_name') is not distinct from (old_row.receipt,old_row.receipt_type,old_row.receipt_name)) then
   return private.eva_finish_event(c,request_id,0);
 end if;
 perform set_config('eva.delivery_correction_reason',reason,true);
 update public.driver_delivery_results x set outcome=state,payment=p,amount=paid,notes=memo,payment_reference=ref,
    receipt=coalesce(content,x.receipt),
    receipt_type=case when content is null then x.receipt_type else patch->>'attachment_type' end,
    receipt_name=case when content is null then x.receipt_name else patch->>'attachment_name' end,
    updated_at=clock_timestamp()
 where (x.company_id,x.delivery_day,x.sheet_id,x.row_key,x.driver_id)=(c,d,s,r,auth.uid()) returning x.* into new_row;
 insert into private.eva_delivery_edit_history(company_id,request_id,editor,day,sheet_id,row_key,reason,before_values,after_values,previous_receipt)
 values(c,request_id,auth.uid(),d,s,r,reason,to_jsonb(old_row)-'receipt',to_jsonb(new_row)-'receipt',
        case when content is not null and content is distinct from old_row.receipt then old_row.receipt end);
 customer:=(select x.customer_id from private.assigned_driver_stop_customer(c,d,s,r) x);
 if customer is null then return private.eva_finish_event(c,request_id,0); end if;
 insert into public.customer_followups(company_id,internal_id,body,shared_notification,kind)
 values(c,customer,concat_ws(' · ','Corrección de entrega',old_row.invoice,reason),true,'note') returning id into followup;
 update private.eva_route_activity a set followup_id=followup where a.id=(
  select b.id from private.eva_route_activity b where (b.company_id,b.day,b.sheet_id,b.row_key,b.driver_id,b.kind)=(c,d,s,r,auth.uid(),'delivery_corrected')
  order by b.id desc limit 1);
 insert into public.customer_notifications(followup_id,company_id,recipient_id)
 select followup,c,x.user_id from private.eva_driver_followup_recipients(c,customer) x where x.user_id<>auth.uid();
 get diagnostics sent=row_count;
 return private.eva_finish_event(c,request_id,sent);
end $$;

revoke all on function public.eva_delivery_edit_state(uuid,date,text,text),public.eva_edit_driver_delivery(uuid,date,text,text,timestamptz,jsonb,uuid) from public,anon,authenticated,service_role;
grant execute on function public.eva_delivery_edit_state(uuid,date,text,text),public.eva_edit_driver_delivery(uuid,date,text,text,timestamptz,jsonb,uuid) to authenticated;
insert into private.eva_operational_edit_rollback values
 ('installed',pg_get_functiondef('public.accept_company_invitation(uuid)'::regprocedure));
notify pgrst,'reload schema';
commit;