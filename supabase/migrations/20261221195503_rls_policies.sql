-- Breeze Zone platform — 04: Row Level Security and grants
--
-- Model:
--   anon        : read ACTIVE services/categories, APPROVED reviews,
--                 PUBLISHED portfolio, PUBLIC settings only. No direct
--                 booking/customer insert — public bookings go through
--                 the create_booking() RPC (migration 05) only.
--   admin       : everything.
--   manager     : operations (bookings, staff, services, portfolio,
--                 reviews, notifications) + finance read/write.
--   accountant  : invoices, payments, expenses; read customers/bookings.
--   technician  : only own assigned jobs, own availability/time-off,
--                 own job/booking photos; status changes via RPC only.
-- Inactive profiles (is_active = false) get no staff access at all.
-- service_role bypasses RLS by design — that key must never reach a browser.

do $$
declare t text;
begin
  foreach t in array array[
    'profiles','customers','service_categories','services','staff',
    'staff_availability','staff_time_off','bookings',
    'booking_status_history','assignments','invoices','invoice_items',
    'payments','expenses','notification_templates','notifications',
    'reviews','portfolio_projects','portfolio_images','booking_photos',
    'job_photos','site_settings','activity_logs'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
end $$;

-- --------------------------------------------------------------- grants
grant select on public.service_categories, public.services, public.reviews,
  public.portfolio_projects, public.portfolio_images, public.site_settings
  to anon;

grant select, insert, update, delete on
  public.profiles, public.customers, public.service_categories,
  public.services, public.staff, public.staff_availability,
  public.staff_time_off, public.bookings, public.assignments,
  public.invoices, public.invoice_items, public.payments, public.expenses,
  public.notification_templates, public.notifications, public.reviews,
  public.portfolio_projects, public.portfolio_images,
  public.booking_photos, public.job_photos, public.site_settings
  to authenticated;

grant select on public.booking_status_history, public.activity_logs
  to authenticated;

-- Reference-number triggers run as the inserting user on direct inserts
-- (manager creating a booking/invoice in the dashboard).
grant usage, select on sequence public.booking_reference_seq,
  public.invoice_number_seq to authenticated;

-- ------------------------------------------------------------- profiles
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid()
         or public.has_role(array['admin','manager']::public.app_role[]));

drop policy if exists profiles_insert_admin on public.profiles;
create policy profiles_insert_admin on public.profiles for insert to authenticated
  with check (public.is_admin());

drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid() or public.is_admin())
  with check (id = auth.uid() or public.is_admin());
-- Role/activation changes are additionally blocked by tg_profile_guard.

drop policy if exists profiles_delete_admin on public.profiles;
create policy profiles_delete_admin on public.profiles for delete to authenticated
  using (public.is_admin());

-- ------------------------------------------------------------ customers
drop policy if exists customers_staff on public.customers;
create policy customers_staff on public.customers for all to authenticated
  using (public.has_role(array['admin','manager']::public.app_role[]))
  with check (public.has_role(array['admin','manager']::public.app_role[]));

drop policy if exists customers_accountant_select on public.customers;
create policy customers_accountant_select on public.customers
  for select to authenticated
  using (public.has_role(array['accountant']::public.app_role[]));

drop policy if exists customers_technician_select on public.customers;
create policy customers_technician_select on public.customers
  for select to authenticated
  using (exists (
    select 1 from public.bookings b
    where b.customer_id = customers.id
      and public.is_assigned_to_booking(b.id)));

-- ---------------------------------------------- categories and services
drop policy if exists categories_public_select on public.service_categories;
create policy categories_public_select on public.service_categories
  for select to anon, authenticated using (is_active);

drop policy if exists categories_staff_select on public.service_categories;
create policy categories_staff_select on public.service_categories
  for select to authenticated using (public.is_active_staff());

drop policy if exists categories_write on public.service_categories;
create policy categories_write on public.service_categories
  for insert to authenticated
  with check (public.has_role(array['admin','manager']::public.app_role[]));
drop policy if exists categories_update on public.service_categories;
create policy categories_update on public.service_categories
  for update to authenticated
  using (public.has_role(array['admin','manager']::public.app_role[]))
  with check (public.has_role(array['admin','manager']::public.app_role[]));
drop policy if exists categories_delete on public.service_categories;
create policy categories_delete on public.service_categories
  for delete to authenticated using (public.is_admin());

drop policy if exists services_public_select on public.services;
create policy services_public_select on public.services
  for select to anon, authenticated
  using (is_active and exists (
    select 1 from public.service_categories c
    where c.id = services.category_id and c.is_active));

drop policy if exists services_staff_select on public.services;
create policy services_staff_select on public.services
  for select to authenticated using (public.is_active_staff());

drop policy if exists services_insert on public.services;
create policy services_insert on public.services for insert to authenticated
  with check (public.has_role(array['admin','manager']::public.app_role[]));
drop policy if exists services_update on public.services;
create policy services_update on public.services for update to authenticated
  using (public.has_role(array['admin','manager']::public.app_role[]))
  with check (public.has_role(array['admin','manager']::public.app_role[]));
drop policy if exists services_delete on public.services;
create policy services_delete on public.services for delete to authenticated
  using (public.is_admin());

-- ---------------------------------------------------------------- staff
drop policy if exists staff_admin_manager on public.staff;
create policy staff_admin_manager on public.staff for all to authenticated
  using (public.has_role(array['admin','manager']::public.app_role[]))
  with check (public.has_role(array['admin','manager']::public.app_role[]));

drop policy if exists staff_accountant_select on public.staff;
create policy staff_accountant_select on public.staff for select to authenticated
  using (public.has_role(array['accountant']::public.app_role[]));

drop policy if exists staff_own_select on public.staff;
create policy staff_own_select on public.staff for select to authenticated
  using (profile_id = auth.uid() and public.is_active_staff());

-- Availability / time-off: admin+manager all, technician own rows only.
drop policy if exists availability_admin_manager on public.staff_availability;
create policy availability_admin_manager on public.staff_availability
  for all to authenticated
  using (public.has_role(array['admin','manager']::public.app_role[]))
  with check (public.has_role(array['admin','manager']::public.app_role[]));
drop policy if exists availability_own on public.staff_availability;
create policy availability_own on public.staff_availability
  for all to authenticated
  using (staff_id = public.current_staff_id())
  with check (staff_id = public.current_staff_id());
drop policy if exists availability_accountant_select on public.staff_availability;
create policy availability_accountant_select on public.staff_availability
  for select to authenticated
  using (public.has_role(array['accountant']::public.app_role[]));

drop policy if exists time_off_admin_manager on public.staff_time_off;
create policy time_off_admin_manager on public.staff_time_off
  for all to authenticated
  using (public.has_role(array['admin','manager']::public.app_role[]))
  with check (public.has_role(array['admin','manager']::public.app_role[]));
drop policy if exists time_off_own on public.staff_time_off;
create policy time_off_own on public.staff_time_off
  for all to authenticated
  using (staff_id = public.current_staff_id())
  with check (staff_id = public.current_staff_id());

-- ------------------------------------------------------------- bookings
drop policy if exists bookings_admin_manager on public.bookings;
create policy bookings_admin_manager on public.bookings for all to authenticated
  using (public.has_role(array['admin','manager']::public.app_role[]))
  with check (public.has_role(array['admin','manager']::public.app_role[]));

drop policy if exists bookings_accountant_select on public.bookings;
create policy bookings_accountant_select on public.bookings
  for select to authenticated
  using (public.has_role(array['accountant']::public.app_role[]));

-- Technician: read own assigned jobs only. No direct UPDATE — status
-- changes go through technician_update_job_status() so a technician
-- cannot edit price, address or customer details.
drop policy if exists bookings_technician_select on public.bookings;
create policy bookings_technician_select on public.bookings
  for select to authenticated
  using (public.is_assigned_to_booking(id));

drop policy if exists history_staff_select on public.booking_status_history;
create policy history_staff_select on public.booking_status_history
  for select to authenticated
  using (public.has_role(array['admin','manager','accountant']::public.app_role[])
         or public.is_assigned_to_booking(booking_id));

drop policy if exists assignments_admin_manager on public.assignments;
create policy assignments_admin_manager on public.assignments
  for all to authenticated
  using (public.has_role(array['admin','manager']::public.app_role[]))
  with check (public.has_role(array['admin','manager']::public.app_role[]));

drop policy if exists assignments_accountant_select on public.assignments;
create policy assignments_accountant_select on public.assignments
  for select to authenticated
  using (public.has_role(array['accountant']::public.app_role[]));

drop policy if exists assignments_own_select on public.assignments;
create policy assignments_own_select on public.assignments
  for select to authenticated
  using (staff_id = public.current_staff_id());

-- ---------------------------------------------------------------- money
-- Technicians have no finance access.
drop policy if exists invoices_finance on public.invoices;
create policy invoices_finance on public.invoices for all to authenticated
  using (public.has_role(array['admin','manager','accountant']::public.app_role[]))
  with check (public.has_role(array['admin','manager','accountant']::public.app_role[]));

drop policy if exists invoice_items_finance on public.invoice_items;
create policy invoice_items_finance on public.invoice_items
  for all to authenticated
  using (public.has_role(array['admin','manager','accountant']::public.app_role[]))
  with check (public.has_role(array['admin','manager','accountant']::public.app_role[]));

drop policy if exists payments_finance_select_insert_update on public.payments;
create policy payments_finance_select_insert_update on public.payments
  for select to authenticated
  using (public.has_role(array['admin','manager','accountant']::public.app_role[]));
drop policy if exists payments_insert on public.payments;
create policy payments_insert on public.payments for insert to authenticated
  with check (public.has_role(array['admin','manager','accountant']::public.app_role[]));
drop policy if exists payments_update on public.payments;
create policy payments_update on public.payments for update to authenticated
  using (public.has_role(array['admin','manager','accountant']::public.app_role[]))
  with check (public.has_role(array['admin','manager','accountant']::public.app_role[]));
drop policy if exists payments_delete_admin on public.payments;
create policy payments_delete_admin on public.payments for delete to authenticated
  using (public.is_admin());

drop policy if exists expenses_finance on public.expenses;
create policy expenses_finance on public.expenses
  for select to authenticated
  using (public.has_role(array['admin','manager','accountant']::public.app_role[]));
drop policy if exists expenses_insert on public.expenses;
create policy expenses_insert on public.expenses for insert to authenticated
  with check (public.has_role(array['admin','manager','accountant']::public.app_role[]));
drop policy if exists expenses_update on public.expenses;
create policy expenses_update on public.expenses for update to authenticated
  using (public.has_role(array['admin','manager','accountant']::public.app_role[]))
  with check (public.has_role(array['admin','manager','accountant']::public.app_role[]));
drop policy if exists expenses_delete on public.expenses;
create policy expenses_delete on public.expenses for delete to authenticated
  using (public.has_role(array['admin','manager']::public.app_role[]));

-- --------------------------------------------------------- notifications
drop policy if exists templates_staff_select on public.notification_templates;
create policy templates_staff_select on public.notification_templates
  for select to authenticated using (public.is_active_staff() and is_active);
drop policy if exists templates_admin_manager on public.notification_templates;
create policy templates_admin_manager on public.notification_templates
  for all to authenticated
  using (public.has_role(array['admin','manager']::public.app_role[]))
  with check (public.has_role(array['admin','manager']::public.app_role[]));

drop policy if exists notifications_select on public.notifications;
create policy notifications_select on public.notifications
  for select to authenticated
  using (recipient_profile_id = auth.uid()
         or public.has_role(array['admin','manager']::public.app_role[]));
drop policy if exists notifications_insert on public.notifications;
create policy notifications_insert on public.notifications
  for insert to authenticated
  with check (public.has_role(array['admin','manager']::public.app_role[]));
drop policy if exists notifications_update on public.notifications;
create policy notifications_update on public.notifications
  for update to authenticated
  using (recipient_profile_id = auth.uid()
         or public.has_role(array['admin','manager']::public.app_role[]))
  with check (recipient_profile_id = auth.uid()
              or public.has_role(array['admin','manager']::public.app_role[]));
drop policy if exists notifications_delete_admin on public.notifications;
create policy notifications_delete_admin on public.notifications
  for delete to authenticated using (public.is_admin());

-- --------------------------------------------------------------- reviews
drop policy if exists reviews_public_select on public.reviews;
create policy reviews_public_select on public.reviews
  for select to anon, authenticated using (status = 'approved');

drop policy if exists reviews_admin_manager on public.reviews;
create policy reviews_admin_manager on public.reviews for all to authenticated
  using (public.has_role(array['admin','manager']::public.app_role[]))
  with check (public.has_role(array['admin','manager']::public.app_role[]));

-- ------------------------------------------------------------- portfolio
drop policy if exists portfolio_public_select on public.portfolio_projects;
create policy portfolio_public_select on public.portfolio_projects
  for select to anon, authenticated using (is_published);

drop policy if exists portfolio_staff_select on public.portfolio_projects;
create policy portfolio_staff_select on public.portfolio_projects
  for select to authenticated using (public.is_active_staff());

drop policy if exists portfolio_write on public.portfolio_projects;
create policy portfolio_write on public.portfolio_projects
  for insert to authenticated
  with check (public.has_role(array['admin','manager']::public.app_role[]));
drop policy if exists portfolio_update on public.portfolio_projects;
create policy portfolio_update on public.portfolio_projects
  for update to authenticated
  using (public.has_role(array['admin','manager']::public.app_role[]))
  with check (public.has_role(array['admin','manager']::public.app_role[]));
drop policy if exists portfolio_delete on public.portfolio_projects;
create policy portfolio_delete on public.portfolio_projects
  for delete to authenticated
  using (public.has_role(array['admin','manager']::public.app_role[]));

drop policy if exists portfolio_images_public_select on public.portfolio_images;
create policy portfolio_images_public_select on public.portfolio_images
  for select to anon, authenticated
  using (exists (
    select 1 from public.portfolio_projects p
    where p.id = portfolio_images.project_id and p.is_published));

drop policy if exists portfolio_images_staff_select on public.portfolio_images;
create policy portfolio_images_staff_select on public.portfolio_images
  for select to authenticated using (public.is_active_staff());

drop policy if exists portfolio_images_write on public.portfolio_images;
create policy portfolio_images_write on public.portfolio_images
  for insert to authenticated
  with check (public.has_role(array['admin','manager']::public.app_role[]));
drop policy if exists portfolio_images_update on public.portfolio_images;
create policy portfolio_images_update on public.portfolio_images
  for update to authenticated
  using (public.has_role(array['admin','manager']::public.app_role[]))
  with check (public.has_role(array['admin','manager']::public.app_role[]));
drop policy if exists portfolio_images_delete on public.portfolio_images;
create policy portfolio_images_delete on public.portfolio_images
  for delete to authenticated
  using (public.has_role(array['admin','manager']::public.app_role[]));

-- ---------------------------------------------------------------- photos
drop policy if exists booking_photos_admin_manager on public.booking_photos;
create policy booking_photos_admin_manager on public.booking_photos
  for all to authenticated
  using (public.has_role(array['admin','manager']::public.app_role[]))
  with check (public.has_role(array['admin','manager']::public.app_role[]));

drop policy if exists booking_photos_technician_select on public.booking_photos;
create policy booking_photos_technician_select on public.booking_photos
  for select to authenticated
  using (public.is_assigned_to_booking(booking_id));
drop policy if exists booking_photos_technician_insert on public.booking_photos;
create policy booking_photos_technician_insert on public.booking_photos
  for insert to authenticated
  with check (public.is_assigned_to_booking(booking_id)
              and uploaded_by = auth.uid());

drop policy if exists job_photos_admin_manager on public.job_photos;
create policy job_photos_admin_manager on public.job_photos
  for all to authenticated
  using (public.has_role(array['admin','manager']::public.app_role[]))
  with check (public.has_role(array['admin','manager']::public.app_role[]));

drop policy if exists job_photos_technician_select on public.job_photos;
create policy job_photos_technician_select on public.job_photos
  for select to authenticated
  using (public.is_assigned_to_booking(booking_id));
drop policy if exists job_photos_technician_insert on public.job_photos;
create policy job_photos_technician_insert on public.job_photos
  for insert to authenticated
  with check (public.is_assigned_to_booking(booking_id)
              and uploaded_by = auth.uid()
              and (staff_id is null or staff_id = public.current_staff_id()));
drop policy if exists job_photos_technician_update on public.job_photos;
create policy job_photos_technician_update on public.job_photos
  for update to authenticated
  using (uploaded_by = auth.uid() and public.is_assigned_to_booking(booking_id))
  with check (uploaded_by = auth.uid() and public.is_assigned_to_booking(booking_id));
drop policy if exists job_photos_technician_delete on public.job_photos;
create policy job_photos_technician_delete on public.job_photos
  for delete to authenticated
  using (uploaded_by = auth.uid() and public.is_assigned_to_booking(booking_id));

-- -------------------------------------------------------------- settings
drop policy if exists settings_public_select on public.site_settings;
create policy settings_public_select on public.site_settings
  for select to anon, authenticated using (is_public);

drop policy if exists settings_staff_select on public.site_settings;
create policy settings_staff_select on public.site_settings
  for select to authenticated
  using (public.has_role(array['admin','manager']::public.app_role[]));

drop policy if exists settings_admin_write on public.site_settings;
create policy settings_admin_write on public.site_settings
  for insert to authenticated with check (public.is_admin());
drop policy if exists settings_admin_update on public.site_settings;
create policy settings_admin_update on public.site_settings
  for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists settings_admin_delete on public.site_settings;
create policy settings_admin_delete on public.site_settings
  for delete to authenticated using (public.is_admin());

-- ----------------------------------------------------------- activity log
drop policy if exists activity_logs_select on public.activity_logs;
create policy activity_logs_select on public.activity_logs
  for select to authenticated
  using (public.has_role(array['admin','manager']::public.app_role[]));
-- No insert/update/delete policies: only definer triggers write here.
