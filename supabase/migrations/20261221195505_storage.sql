-- Breeze Zone platform — 06: Storage buckets and policies
--
-- Path conventions (first folder is the owning record id):
--   booking-photos/{booking_id}/{uuid}.jpg     PRIVATE
--   job-photos/{booking_id}/{uuid}.jpg         PRIVATE
--   staff-documents/{staff_id}/{filename}      PRIVATE
--   receipts/{invoice_or_expense_id}/{file}    PRIVATE
--   portfolio/{project_id}/{uuid}.jpg          PUBLIC read
--   service-images/{slug}/{uuid}.jpg           PUBLIC read
-- Anonymous upload is allowed for exactly one thing: the optional photo
-- on a just-created booking, authorised by the hashed, expiring
-- upload_token returned by create_booking() (docs/SETUP.md contract),
-- at path booking-photos/{booking_id}/{upload_token}/{file}.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('booking-photos',  'booking-photos',  false, 10485760,
     array['image/jpeg','image/png','image/webp','image/heic','image/heif']),
  ('job-photos',      'job-photos',      false, 10485760,
     array['image/jpeg','image/png','image/webp','image/heic','image/heif']),
  ('staff-documents', 'staff-documents', false, 10485760,
     array['image/jpeg','image/png','image/webp','application/pdf']),
  ('receipts',        'receipts',        false, 10485760,
     array['image/jpeg','image/png','image/webp','application/pdf']),
  ('portfolio',       'portfolio',       true,  10485760,
     array['image/jpeg','image/png','image/webp']),
  ('service-images',  'service-images',  true,  10485760,
     array['image/jpeg','image/png','image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Safely parse the first path folder as a uuid (null when it is not one).
create or replace function public.storage_path_owner_id(p_name text)
returns uuid
language plpgsql immutable set search_path = public
as $$
begin
  return (storage.foldername(p_name))[1]::uuid;
exception when others then
  return null;
end $$;

revoke all on function public.storage_path_owner_id(text) from public;
grant execute on function public.storage_path_owner_id(text) to authenticated;

-- Supabase normally grants these already; state them so policies below
-- are the only gate (RLS still restricts every row).
grant select, insert on storage.objects to anon;
grant select, insert, update, delete on storage.objects to authenticated;

-- ------------------------------------------------------------ public read
drop policy if exists bz_public_images_read on storage.objects;
create policy bz_public_images_read on storage.objects
  for select to anon, authenticated
  using (bucket_id in ('portfolio', 'service-images'));

-- ---------------------------------------------- admin/manager: everything
drop policy if exists bz_admin_manager_all on storage.objects;
create policy bz_admin_manager_all on storage.objects
  for all to authenticated
  using (bucket_id in ('booking-photos','job-photos','staff-documents',
                       'receipts','portfolio','service-images')
         and public.has_role(array['admin','manager']::public.app_role[]))
  with check (bucket_id in ('booking-photos','job-photos','staff-documents',
                            'receipts','portfolio','service-images')
              and public.has_role(array['admin','manager']::public.app_role[]));

-- ------------------------------------------------- accountant: receipts
drop policy if exists bz_accountant_receipts_select on storage.objects;
create policy bz_accountant_receipts_select on storage.objects
  for select to authenticated
  using (bucket_id = 'receipts'
         and public.has_role(array['accountant']::public.app_role[]));

drop policy if exists bz_accountant_receipts_insert on storage.objects;
create policy bz_accountant_receipts_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'receipts'
              and public.has_role(array['accountant']::public.app_role[]));

drop policy if exists bz_accountant_receipts_update on storage.objects;
create policy bz_accountant_receipts_update on storage.objects
  for update to authenticated
  using (bucket_id = 'receipts'
         and public.has_role(array['accountant']::public.app_role[]))
  with check (bucket_id = 'receipts'
              and public.has_role(array['accountant']::public.app_role[]));
-- Receipt deletion stays admin/manager only (policy above).

-- ------------------------------ technician: own assigned job photos only
drop policy if exists bz_technician_photos_select on storage.objects;
create policy bz_technician_photos_select on storage.objects
  for select to authenticated
  using (bucket_id in ('booking-photos', 'job-photos')
         and public.is_assigned_to_booking(
               public.storage_path_owner_id(name)));

drop policy if exists bz_technician_photos_insert on storage.objects;
create policy bz_technician_photos_insert on storage.objects
  for insert to authenticated
  with check (bucket_id in ('booking-photos', 'job-photos')
              and public.is_assigned_to_booking(
                    public.storage_path_owner_id(name)));

drop policy if exists bz_technician_photos_update on storage.objects;
create policy bz_technician_photos_update on storage.objects
  for update to authenticated
  using (bucket_id in ('booking-photos', 'job-photos')
         and owner = auth.uid()
         and public.is_assigned_to_booking(
               public.storage_path_owner_id(name)))
  with check (bucket_id in ('booking-photos', 'job-photos')
              and owner = auth.uid()
              and public.is_assigned_to_booking(
                    public.storage_path_owner_id(name)));

drop policy if exists bz_technician_photos_delete on storage.objects;
create policy bz_technician_photos_delete on storage.objects
  for delete to authenticated
  using (bucket_id in ('booking-photos', 'job-photos')
         and owner = auth.uid()
         and public.is_assigned_to_booking(
               public.storage_path_owner_id(name)));

-- ------------------------------------------ staff: read own documents
drop policy if exists bz_staff_documents_own_select on storage.objects;
create policy bz_staff_documents_own_select on storage.objects
  for select to authenticated
  using (bucket_id = 'staff-documents'
         and public.storage_path_owner_id(name) = public.current_staff_id());

-- ----------------- anon: one booking photo via upload token only
-- SECURITY DEFINER so the policy can verify the token hash against the
-- bookings table without granting anon any table access. One photo per
-- booking: once an object exists under the booking folder, uploads stop.
create or replace function public.verify_booking_photo_upload(p_name text)
returns boolean
language plpgsql stable security definer set search_path = public
as $$
declare
  v_parts text[] := storage.foldername(p_name);
  v_booking_id uuid;
begin
  if array_length(v_parts, 1) is distinct from 2 then
    return false;
  end if;
  begin
    v_booking_id := v_parts[1]::uuid;
  exception when others then
    return false;
  end;
  return exists (
    select 1 from public.bookings b
    where b.id = v_booking_id
      and b.upload_token_hash is not null
      and b.upload_token_expires_at > now()
      and b.upload_token_hash = encode(sha256(v_parts[2]::bytea), 'hex')
  ) and not exists (
    select 1 from storage.objects o
    where o.bucket_id = 'booking-photos'
      and o.name like v_booking_id::text || '/%'
  );
end $$;

revoke all on function public.verify_booking_photo_upload(text) from public;
grant execute on function public.verify_booking_photo_upload(text)
  to anon, authenticated;

drop policy if exists bz_anon_booking_photo_insert on storage.objects;
create policy bz_anon_booking_photo_insert on storage.objects
  for insert to anon
  with check (bucket_id = 'booking-photos'
              and public.verify_booking_photo_upload(name));
-- No anon select/update/delete on booking-photos.
