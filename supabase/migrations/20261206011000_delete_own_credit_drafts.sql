begin;

grant delete on public.credit_drafts to authenticated;
create policy credit_drafts_delete_own_guard on public.credit_drafts
  as restrictive for delete to authenticated
  using (user_id = (select auth.uid()) and private.can_manage_credit_products(company_id));

commit;
