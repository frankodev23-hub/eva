begin;
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('eva-profile-photos','eva-profile-photos',false,2097152,array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

create policy eva_profile_photo_select on storage.objects for select to authenticated
  using (bucket_id='eva-profile-photos' and name=auth.uid()::text||'/avatar');
create policy eva_profile_photo_insert on storage.objects for insert to authenticated
  with check (bucket_id='eva-profile-photos' and name=auth.uid()::text||'/avatar');
create policy eva_profile_photo_update on storage.objects for update to authenticated
  using (bucket_id='eva-profile-photos' and name=auth.uid()::text||'/avatar')
  with check (bucket_id='eva-profile-photos' and name=auth.uid()::text||'/avatar');
commit;
