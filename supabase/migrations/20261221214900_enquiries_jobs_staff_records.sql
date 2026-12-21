-- Breeze Zone platform — 08: enquiries, job workflow, staff records
-- Additive only. Safe to run after migrations 01–07 (20261221195500–06).
-- Nothing here is applied automatically; run in Supabase SQL Editor.
-- Money stays AED. VAT is NOT assumed: the seeded setting defaults to 0%
-- and must be changed to 5 only if the business is VAT-registered.

-- ------------------------------------------------------------- enums
do $$ begin
  create type public.enquiry_status as enum
    ('new', 'contacted', 'quotation_sent', 'converted', 'lost');
exception when duplicate_object then null; end $$;

-- Extra booking/expense values used by the upgraded dashboard.
-- (Added values are not used inside this same migration.)
alter type public.booking_status add value if not exists 'new';
alter type public.booking_status add value if not exists 'rescheduled';
alter type public.expense_category add value if not exists 'staff_expenses';
alter type public.expense_category add value if not exists 'transportation';
alter type public.expense_category add value if not exists 'equipment';
alter type public.expense_category add value if not exists 'maintenance';

create sequence if not exists public.enquiry_reference_seq start with 1;
grant usage, select on sequence public.enquiry_reference_seq to authenticated;

-- ------------------------------------------------------------- enquiries
create table if not exists public.enquiries (
  id                    uuid primary key default extensions.gen_random_uuid(),
  reference             text unique,  -- BZ-ENQ-YYYY-NNNNNN by trigger
  customer_id           uuid references public.customers (id) on delete set null,
  full_name             text not null check (char_length(trim(full_name)) between 2 and 120),
  phone                 text not null check (phone ~ '^\+?[0-9 ()-]{7,20}$'),
  whatsapp              text check (whatsapp is null or whatsapp ~ '^\+?[0-9 ()-]{7,20}$'),
  email                 text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  service_id            uuid references public.services (id) on delete set null,
  category_id           uuid references public.service_categories (id) on delete set null,
  requested_service     text check (requested_service is null or char_length(requested_service) <= 160),
  property_type         text check (property_type is null or property_type in
                          ('apartment','villa','office','shop','warehouse','other')),
  city                  text check (city is null or char_length(trim(city)) between 2 and 80),
  area                  text check (area is null or char_length(area) <= 120),
  address               text check (address is null or char_length(address) <= 500),
  message               text check (message is null or char_length(message) <= 2000),
  source                text not null default 'manual'
                          check (source in ('website','whatsapp','phone','email','manual','other')),
  status                public.enquiry_status not null default 'new',
  follow_up_date        date,
  quoted_amount_aed     numeric(12,2) check (quoted_amount_aed is null or quoted_amount_aed >= 0),
  internal_notes        text check (internal_notes is null or char_length(internal_notes) <= 4000),
  converted_customer_id uuid references public.customers (id) on delete set null,
  converted_booking_id  uuid references public.bookings (id) on delete set null,
  converted_at          timestamptz,
  dedupe_token          uuid unique,
  created_by            uuid references public.profiles (id) on delete set null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);
create index if not exists enquiries_status_created_idx
  on public.enquiries (status, created_at desc);
create index if not exists enquiries_follow_up_idx
  on public.enquiries (follow_up_date) where status in ('new','contacted','quotation_sent');
create index if not exists enquiries_phone_idx on public.enquiries (phone);

create or replace function public.tg_enquiry_reference()
returns trigger language plpgsql set search_path = public
as $$
begin
  if new.reference is null then
    new.reference := 'BZ-ENQ-' ||
      to_char(now() at time zone 'Asia/Dubai', 'YYYY') || '-' ||
      lpad(nextval('public.enquiry_reference_seq')::text, 6, '0');
  end if;
  return new;
end $$;
drop trigger if exists enquiry_reference on public.enquiries;
create trigger enquiry_reference before insert on public.enquiries
  for each row execute function public.tg_enquiry_reference();

-- ------------------------------------------- customer / staff extra fields
alter table public.customers
  add column if not exists property_type text
    check (property_type is null or property_type in
      ('apartment','villa','office','shop','warehouse','other')),
  add column if not exists complaints text
    check (complaints is null or char_length(complaints) <= 4000);

alter table public.staff
  add column if not exists skills text
    check (skills is null or char_length(skills) <= 1000);

-- ------------------------------------------------- jobs / work orders
-- A job is an assignment on a booking; workflow fields live on assignments
-- so technician RLS (own assignments only) keeps applying unchanged.
alter table public.assignments
  add column if not exists workflow_status text not null default 'assigned'
    check (workflow_status in ('created','assigned','accepted','arrived',
      'work_started','work_completed','customer_approval',
      'invoice_generated','cancelled')),
  add column if not exists materials_used text
    check (materials_used is null or char_length(materials_used) <= 2000),
  add column if not exists materials_cost_aed numeric(12,2)
    check (materials_cost_aed is null or materials_cost_aed >= 0),
  add column if not exists labour_charge_aed numeric(12,2)
    check (labour_charge_aed is null or labour_charge_aed >= 0),
  add column if not exists customer_feedback text
    check (customer_feedback is null or char_length(customer_feedback) <= 2000),
  add column if not exists arrived_at timestamptz,
  add column if not exists started_at timestamptz,
  add column if not exists completed_at timestamptz,
  add column if not exists customer_approved_at timestamptz;

-- Keep workflow roughly in step when the technician updates assignment
-- status, without overwriting later admin stages (approval/invoice).
create or replace function public.tg_assignment_workflow_sync()
returns trigger language plpgsql set search_path = public
as $$
begin
  if new.workflow_status in ('customer_approval','invoice_generated') then
    return new;
  end if;
  if new.status = 'accepted' and new.workflow_status in ('created','assigned') then
    new.workflow_status := 'accepted';
  elsif new.status = 'in_progress' then
    new.workflow_status := 'work_started';
    new.started_at := coalesce(new.started_at, now());
  elsif new.status = 'completed' then
    new.workflow_status := 'work_completed';
    new.completed_at := coalesce(new.completed_at, now());
  elsif new.status = 'cancelled' then
    new.workflow_status := 'cancelled';
  end if;
  return new;
end $$;
drop trigger if exists assignment_workflow_sync on public.assignments;
create trigger assignment_workflow_sync before update of status
  on public.assignments for each row
  execute function public.tg_assignment_workflow_sync();

-- ------------------------------------------------------- staff records
create table if not exists public.staff_attendance (
  id          uuid primary key default extensions.gen_random_uuid(),
  staff_id    uuid not null references public.staff (id) on delete cascade,
  work_date   date not null default (now() at time zone 'Asia/Dubai')::date,
  status      text not null default 'present'
                check (status in ('present','absent','late','half_day','leave','off')),
  check_in    time,
  check_out   time,
  notes       text check (notes is null or char_length(notes) <= 1000),
  created_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (staff_id, work_date),
  check (check_out is null or check_in is null or check_out > check_in)
);
create index if not exists staff_attendance_date_idx
  on public.staff_attendance (work_date desc, staff_id);

create table if not exists public.staff_leave (
  id          uuid primary key default extensions.gen_random_uuid(),
  staff_id    uuid not null references public.staff (id) on delete cascade,
  starts_on   date not null,
  ends_on     date not null,
  leave_type  text not null default 'annual'
                check (leave_type in ('annual','sick','unpaid','emergency','other')),
  status      text not null default 'pending'
                check (status in ('pending','approved','rejected','cancelled')),
  reason      text check (reason is null or char_length(reason) <= 1000),
  reviewed_by uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (ends_on >= starts_on)
);
create index if not exists staff_leave_staff_idx
  on public.staff_leave (staff_id, starts_on desc);

create table if not exists public.staff_salaries (
  id             uuid primary key default extensions.gen_random_uuid(),
  staff_id       uuid not null references public.staff (id) on delete restrict,
  period_month   date not null,  -- first day of the month
  basic_aed      numeric(12,2) not null default 0 check (basic_aed >= 0),
  allowances_aed numeric(12,2) not null default 0 check (allowances_aed >= 0),
  deductions_aed numeric(12,2) not null default 0 check (deductions_aed >= 0),
  net_aed        numeric(12,2) generated always as
                   (basic_aed + allowances_aed - deductions_aed) stored,
  paid_on        date,
  method         public.payment_method not null default 'bank_transfer',
  reference      text check (reference is null or char_length(reference) <= 200),
  notes          text check (notes is null or char_length(notes) <= 1000),
  created_by     uuid references public.profiles (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (staff_id, period_month),
  check (extract(day from period_month) = 1)
);
create index if not exists staff_salaries_period_idx
  on public.staff_salaries (period_month desc, staff_id);

-- ------------------------------------------------------------- settings
insert into public.site_settings (key, value, is_public, description)
values
  ('vat_registered', 'false'::jsonb, false,
   'Set true only if the business is UAE VAT-registered'),
  ('vat_rate_percent', '0'::jsonb, false,
   'Editable VAT % applied to new invoices. UAE standard rate is 5 — '
   || 'set to 5 only if VAT-registered; existing invoices keep their own rate'),
  ('working_hours', '"24 hours"'::jsonb, true,
   'Business working hours shown to customers (confirm exact days/hours)')
on conflict (key) do nothing;

-- ------------------------------------------------------------------- RLS
do $$
declare t text;
begin
  foreach t in array array['enquiries','staff_attendance','staff_leave','staff_salaries']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format(
      'grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop trigger if exists set_updated_at on public.%I', t);
    execute format(
      'create trigger set_updated_at before update on public.%I
       for each row execute function public.tg_set_updated_at()', t);
    execute format('drop trigger if exists activity_log on public.%I', t);
    execute format(
      'create trigger activity_log after insert or update or delete
       on public.%I for each row execute function public.tg_activity_log()', t);
  end loop;
end $$;

drop policy if exists enquiries_admin_manager on public.enquiries;
create policy enquiries_admin_manager on public.enquiries
  for all to authenticated
  using (public.has_role(array['admin','manager']::public.app_role[]))
  with check (public.has_role(array['admin','manager']::public.app_role[]));
drop policy if exists enquiries_accountant_select on public.enquiries;
create policy enquiries_accountant_select on public.enquiries
  for select to authenticated
  using (public.has_role(array['accountant']::public.app_role[]));

drop policy if exists attendance_admin_manager on public.staff_attendance;
create policy attendance_admin_manager on public.staff_attendance
  for all to authenticated
  using (public.has_role(array['admin','manager']::public.app_role[]))
  with check (public.has_role(array['admin','manager']::public.app_role[]));
drop policy if exists attendance_own_select on public.staff_attendance;
create policy attendance_own_select on public.staff_attendance
  for select to authenticated
  using (staff_id = public.current_staff_id());

drop policy if exists leave_admin_manager on public.staff_leave;
create policy leave_admin_manager on public.staff_leave
  for all to authenticated
  using (public.has_role(array['admin','manager']::public.app_role[]))
  with check (public.has_role(array['admin','manager']::public.app_role[]));
drop policy if exists leave_own_select on public.staff_leave;
create policy leave_own_select on public.staff_leave
  for select to authenticated
  using (staff_id = public.current_staff_id());
drop policy if exists leave_own_insert on public.staff_leave;
create policy leave_own_insert on public.staff_leave
  for insert to authenticated
  with check (staff_id = public.current_staff_id() and status = 'pending');

-- Salaries are confidential: admin/manager/accountant, or own record only.
drop policy if exists salaries_finance on public.staff_salaries;
create policy salaries_finance on public.staff_salaries
  for all to authenticated
  using (public.has_role(array['admin','manager','accountant']::public.app_role[]))
  with check (public.has_role(array['admin','manager','accountant']::public.app_role[]));
drop policy if exists salaries_own_select on public.staff_salaries;
create policy salaries_own_select on public.staff_salaries
  for select to authenticated
  using (staff_id = public.current_staff_id());

-- ------------------------------------------------- convert enquiry RPC
-- Creates (or reuses by phone) the customer, creates a PENDING booking,
-- marks the enquiry converted. Admin/manager only. Idempotent: converting
-- an already-converted enquiry returns its existing booking.
create or replace function public.convert_enquiry(p_enquiry_id uuid)
returns table (booking_id uuid, booking_reference text, customer_id uuid)
language plpgsql security definer set search_path = public
as $$
declare
  v_enq public.enquiries;
  v_customer_id uuid;
  v_booking public.bookings;
  v_source public.booking_source;
begin
  if not public.has_role(array['admin','manager']::public.app_role[]) then
    raise exception 'Only admin or manager can convert enquiries'
      using errcode = 'insufficient_privilege';
  end if;
  select * into v_enq from public.enquiries where id = p_enquiry_id for update;
  if not found then
    raise exception 'Enquiry not found' using errcode = 'no_data_found';
  end if;
  if v_enq.converted_booking_id is not null then
    select * into v_booking from public.bookings
      where id = v_enq.converted_booking_id;
    return query select v_booking.id, v_booking.reference, v_booking.customer_id;
    return;
  end if;

  v_customer_id := v_enq.customer_id;
  if v_customer_id is null then
    select id into v_customer_id from public.customers
      where phone = v_enq.phone order by created_at limit 1;
  end if;
  if v_customer_id is null then
    insert into public.customers
      (full_name, phone, whatsapp, email, city, area, address, property_type, created_by)
    values
      (v_enq.full_name, v_enq.phone, v_enq.whatsapp, v_enq.email,
       v_enq.city, v_enq.area, v_enq.address, v_enq.property_type, auth.uid())
    returning id into v_customer_id;
  end if;

  v_source := case v_enq.source
    when 'website' then 'website'::public.booking_source
    when 'whatsapp' then 'whatsapp'::public.booking_source
    when 'phone' then 'phone'::public.booking_source
    when 'email' then 'email'::public.booking_source
    else 'admin'::public.booking_source end;

  insert into public.bookings
    (customer_id, service_id, category_id, status, source, description,
     city, requested_service, property_type, area, address,
     quoted_amount_aed, internal_notes, created_by)
  values
    (v_customer_id, v_enq.service_id, v_enq.category_id, 'pending', v_source,
     coalesce(nullif(trim(v_enq.message), ''),
              nullif(trim(v_enq.requested_service), ''),
              'Enquiry ' || coalesce(v_enq.reference, '')),
     v_enq.city, v_enq.requested_service, v_enq.property_type,
     v_enq.area, v_enq.address, v_enq.quoted_amount_aed,
     'Converted from enquiry ' || coalesce(v_enq.reference, v_enq.id::text),
     auth.uid())
  returning * into v_booking;

  update public.enquiries set
    status = 'converted',
    customer_id = v_customer_id,
    converted_customer_id = v_customer_id,
    converted_booking_id = v_booking.id,
    converted_at = now()
  where id = v_enq.id;

  insert into public.notifications
    (template_key, channel, recipient_profile_id, customer_id, booking_id,
     title, body, dedupe_key)
  select 'booking_received_admin', 'in_app', p.id, v_customer_id, v_booking.id,
         'Enquiry converted: ' || v_booking.reference,
         v_enq.full_name || ' enquiry became booking ' || v_booking.reference
           || ' (pending confirmation).',
         'enquiry-converted:' || v_enq.id::text || ':' || p.id::text
  from public.profiles p
  where p.is_active and p.role in ('admin','manager')
  on conflict (dedupe_key) do nothing;

  return query select v_booking.id, v_booking.reference, v_customer_id;
end $$;
revoke all on function public.convert_enquiry(uuid) from public, anon;
grant execute on function public.convert_enquiry(uuid) to authenticated;

-- ------------------------------------------- notification centre helpers
create or replace function public.mark_notifications_read(p_ids uuid[] default null)
returns int
language plpgsql security definer set search_path = public
as $$
declare v_count int;
begin
  update public.notifications
     set read_at = coalesce(read_at, now()),
         status = case when status = 'pending' then 'read'
                       else status end
   where channel = 'in_app'
     and read_at is null
     and recipient_profile_id = auth.uid()
     and (p_ids is null or id = any (p_ids));
  get diagnostics v_count = row_count;
  return v_count;
end $$;
revoke all on function public.mark_notifications_read(uuid[]) from public, anon;
grant execute on function public.mark_notifications_read(uuid[]) to authenticated;
