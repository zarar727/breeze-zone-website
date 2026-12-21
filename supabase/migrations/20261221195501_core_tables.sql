-- Breeze Zone platform — 02: core tables
-- All money is numeric(12,2) AED. Timestamps are timestamptz (store UTC,
-- display Asia/Dubai). RLS is enabled in migration 04; nothing here is
-- reachable by anon except through the policies/RPC defined there.

-- ------------------------------------------------------------- profiles
-- One row per Supabase Auth user. New sign-ups start INACTIVE with the
-- lowest role; an admin must activate them and set the real role (README).
create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  full_name   text not null default '' check (char_length(full_name) <= 120),
  phone       text check (phone is null or char_length(phone) <= 32),
  role        public.app_role not null default 'technician',
  is_active   boolean not null default false,
  avatar_path text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- ------------------------------------------------------------ customers
create table if not exists public.customers (
  id          uuid primary key default extensions.gen_random_uuid(),
  full_name   text not null check (char_length(trim(full_name)) between 2 and 120),
  phone       text not null check (phone ~ '^\+?[0-9 ()-]{7,20}$'),
  whatsapp    text check (whatsapp is null or whatsapp ~ '^\+?[0-9 ()-]{7,20}$'),
  email       text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  city        text check (city is null or char_length(city) <= 80),
  area        text check (area is null or char_length(area) <= 120),
  address     text check (address is null or char_length(address) <= 500),
  notes       text check (notes is null or char_length(notes) <= 2000),
  created_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists customers_phone_idx on public.customers (phone);
create index if not exists customers_name_idx  on public.customers (lower(full_name));

-- ------------------------------------------------- service categories
-- name_ar / description_ar stay NULL until the brothers proofread Arabic.
create table if not exists public.service_categories (
  id             uuid primary key default extensions.gen_random_uuid(),
  slug           text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name_en        text not null check (char_length(name_en) between 2 and 120),
  name_ar        text,
  description_en text check (description_en is null or char_length(description_en) <= 1000),
  description_ar text,
  icon           text,
  image_path     text,  -- public 'service-images' bucket path
  sort_order     int not null default 0,
  is_active      boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create table if not exists public.services (
  id               uuid primary key default extensions.gen_random_uuid(),
  category_id      uuid not null references public.service_categories (id) on delete restrict,
  slug             text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name_en          text not null check (char_length(name_en) between 2 and 160),
  name_ar          text,
  description_en   text check (description_en is null or char_length(description_en) <= 2000),
  description_ar   text,
  image_path       text,
  -- NULL = quoted per job on WhatsApp/email. No prices are seeded.
  price_aed        numeric(12,2) check (price_aed is null or price_aed >= 0),
  duration_minutes int check (duration_minutes is null or duration_minutes between 5 and 1440),
  sort_order       int not null default 0,
  is_active        boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists services_category_idx on public.services (category_id, sort_order);

-- ---------------------------------------------------------------- staff
create table if not exists public.staff (
  id                  uuid primary key default extensions.gen_random_uuid(),
  profile_id          uuid unique references public.profiles (id) on delete set null,
  full_name           text not null check (char_length(trim(full_name)) between 2 and 120),
  phone               text check (phone is null or phone ~ '^\+?[0-9 ()-]{7,20}$'),
  whatsapp            text check (whatsapp is null or whatsapp ~ '^\+?[0-9 ()-]{7,20}$'),
  email               text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  job_title           text check (job_title is null or char_length(job_title) <= 120),
  main_category_id    uuid references public.service_categories (id) on delete set null,
  status              public.staff_status not null default 'active',
  hire_date           date,
  photo_path          text,  -- private 'staff-documents' bucket path
  emergency_contact   text check (emergency_contact is null or char_length(emergency_contact) <= 200),
  notes               text check (notes is null or char_length(notes) <= 2000),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index if not exists staff_status_idx on public.staff (status);

-- Weekly working pattern (Asia/Dubai local times).
create table if not exists public.staff_availability (
  id           uuid primary key default extensions.gen_random_uuid(),
  staff_id     uuid not null references public.staff (id) on delete cascade,
  day_of_week  int not null check (day_of_week between 0 and 6),  -- 0 = Sunday
  start_time   time not null,
  end_time     time not null,
  is_available boolean not null default true,
  unique (staff_id, day_of_week, start_time),
  check (end_time > start_time)
);

create table if not exists public.staff_time_off (
  id         uuid primary key default extensions.gen_random_uuid(),
  staff_id   uuid not null references public.staff (id) on delete cascade,
  starts_at  timestamptz not null,
  ends_at    timestamptz not null,
  reason     text check (reason is null or char_length(reason) <= 500),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at)
);
create index if not exists staff_time_off_staff_idx
  on public.staff_time_off (staff_id, starts_at, ends_at);

-- ------------------------------------------------------------- bookings
create table if not exists public.bookings (
  id                  uuid primary key default extensions.gen_random_uuid(),
  reference           text unique,  -- filled by trigger: BZ-YYYY-NNNNNN
  customer_id         uuid not null references public.customers (id) on delete restrict,
  service_id          uuid references public.services (id) on delete set null,
  category_id         uuid references public.service_categories (id) on delete set null,
  status              public.booking_status not null default 'pending',
  source              public.booking_source not null default 'website',
  priority            public.booking_priority not null default 'normal',
  description         text not null check (char_length(trim(description)) between 5 and 2000),
  -- Website form collects area/address, not city; staff confirm city.
  city                text check (city is null or char_length(trim(city)) between 2 and 80),
  requested_service   text check (requested_service is null or char_length(requested_service) <= 80),
  property_type       text check (property_type is null or property_type in
                        ('apartment','villa','office','shop','warehouse','other')),
  locale              text check (locale is null or locale in ('en','ar')),
  consent_at          timestamptz,
  -- One-photo upload credential: only the SHA-256 hash is stored.
  upload_token_hash   text,
  upload_token_expires_at timestamptz,
  area                text check (area is null or char_length(area) <= 120),
  address             text check (address is null or char_length(address) <= 500),
  preferred_date      date,
  preferred_time_from time,
  preferred_time_to   time,
  scheduled_start     timestamptz,
  scheduled_end       timestamptz,
  quoted_amount_aed   numeric(12,2) check (quoted_amount_aed is null or quoted_amount_aed >= 0),
  internal_notes      text check (internal_notes is null or char_length(internal_notes) <= 4000),
  cancellation_reason text check (cancellation_reason is null or char_length(cancellation_reason) <= 500),
  -- Client-generated UUID per form attempt; makes double-tap/retry safe.
  dedupe_token        uuid unique,
  created_by          uuid references public.profiles (id) on delete set null,
  confirmed_at        timestamptz,
  completed_at        timestamptz,
  cancelled_at        timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  check (preferred_time_to is null or preferred_time_from is null
         or preferred_time_to > preferred_time_from),
  check (scheduled_end is null or scheduled_start is null
         or scheduled_end > scheduled_start)
);
create index if not exists bookings_status_created_idx on public.bookings (status, created_at desc);
create index if not exists bookings_customer_idx       on public.bookings (customer_id);
create index if not exists bookings_scheduled_idx      on public.bookings (scheduled_start, scheduled_end);
create index if not exists bookings_preferred_idx      on public.bookings (preferred_date);

create table if not exists public.booking_status_history (
  id          uuid primary key default extensions.gen_random_uuid(),
  booking_id  uuid not null references public.bookings (id) on delete cascade,
  old_status  public.booking_status,
  new_status  public.booking_status not null,
  changed_by  uuid references public.profiles (id) on delete set null,
  note        text check (note is null or char_length(note) <= 1000),
  created_at  timestamptz not null default now()
);
create index if not exists booking_history_booking_idx
  on public.booking_status_history (booking_id, created_at);

create table if not exists public.assignments (
  id          uuid primary key default extensions.gen_random_uuid(),
  booking_id  uuid not null references public.bookings (id) on delete cascade,
  staff_id    uuid not null references public.staff (id) on delete restrict,
  status      public.assignment_status not null default 'assigned',
  assigned_by uuid references public.profiles (id) on delete set null,
  assigned_at timestamptz not null default now(),
  responded_at timestamptz,
  notes       text check (notes is null or char_length(notes) <= 1000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
-- One live assignment per technician per booking (re-assign after cancel OK).
create unique index if not exists assignments_live_unique
  on public.assignments (booking_id, staff_id) where status <> 'cancelled';
create index if not exists assignments_staff_status_idx
  on public.assignments (staff_id, status);
create index if not exists assignments_booking_idx
  on public.assignments (booking_id);

-- ------------------------------------------------------ invoices / money
create table if not exists public.invoices (
  id               uuid primary key default extensions.gen_random_uuid(),
  invoice_number   text unique,  -- filled by trigger: BZ-INV-YYYY-NNNNNN
  booking_id       uuid references public.bookings (id) on delete set null,
  customer_id      uuid not null references public.customers (id) on delete restrict,
  status           public.invoice_status not null default 'draft',
  currency         text not null default 'AED' check (currency = 'AED'),
  issue_date       date not null default (now() at time zone 'Asia/Dubai')::date,
  due_date         date,
  -- Maintained by triggers from items/payments; do not write from the app.
  subtotal_aed     numeric(12,2) not null default 0 check (subtotal_aed >= 0),
  discount_aed     numeric(12,2) not null default 0 check (discount_aed >= 0),
  tax_rate_percent numeric(5,2) not null default 0 check (tax_rate_percent between 0 and 100),
  tax_amount_aed   numeric(12,2) not null default 0 check (tax_amount_aed >= 0),
  total_aed        numeric(12,2) not null default 0 check (total_aed >= 0),
  amount_paid_aed  numeric(12,2) not null default 0 check (amount_paid_aed >= 0),
  balance_due_aed  numeric(12,2) not null default 0,
  notes            text check (notes is null or char_length(notes) <= 2000),
  created_by       uuid references public.profiles (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (due_date is null or due_date >= issue_date)
  -- discount may exceed the (still empty) subtotal at insert time;
  -- tg_invoice_totals caps the effective discount when totalling.
);
create index if not exists invoices_customer_idx on public.invoices (customer_id);
create index if not exists invoices_booking_idx  on public.invoices (booking_id);
create index if not exists invoices_status_idx   on public.invoices (status, due_date);

create table if not exists public.invoice_items (
  id             uuid primary key default extensions.gen_random_uuid(),
  invoice_id     uuid not null references public.invoices (id) on delete cascade,
  service_id     uuid references public.services (id) on delete set null,
  description    text not null check (char_length(trim(description)) between 2 and 500),
  quantity       numeric(10,2) not null default 1 check (quantity > 0),
  unit_price_aed numeric(12,2) not null check (unit_price_aed >= 0),
  line_total_aed numeric(12,2) generated always as (round(quantity * unit_price_aed, 2)) stored,
  sort_order     int not null default 0,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists invoice_items_invoice_idx on public.invoice_items (invoice_id);

create table if not exists public.payments (
  id           uuid primary key default extensions.gen_random_uuid(),
  invoice_id   uuid not null references public.invoices (id) on delete restrict,
  amount_aed   numeric(12,2) not null check (amount_aed > 0),
  method       public.payment_method not null default 'cash',
  status       public.payment_status not null default 'completed',
  paid_at      timestamptz not null default now(),
  reference    text check (reference is null or char_length(reference) <= 200),
  receipt_path text,  -- private 'receipts' bucket path
  received_by  uuid references public.profiles (id) on delete set null,
  notes        text check (notes is null or char_length(notes) <= 1000),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists payments_invoice_idx on public.payments (invoice_id);
create index if not exists payments_paid_at_idx on public.payments (paid_at desc);

create table if not exists public.expenses (
  id             uuid primary key default extensions.gen_random_uuid(),
  category       public.expense_category not null default 'other',
  description    text not null check (char_length(trim(description)) between 2 and 500),
  amount_aed     numeric(12,2) not null check (amount_aed > 0),
  currency       text not null default 'AED' check (currency = 'AED'),
  spent_on       date not null default (now() at time zone 'Asia/Dubai')::date,
  vendor         text check (vendor is null or char_length(vendor) <= 200),
  method         public.payment_method not null default 'cash',
  booking_id     uuid references public.bookings (id) on delete set null,
  staff_id       uuid references public.staff (id) on delete set null,
  receipt_path   text,  -- private 'receipts' bucket path
  created_by     uuid references public.profiles (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists expenses_spent_on_idx on public.expenses (spent_on desc);
create index if not exists expenses_booking_idx  on public.expenses (booking_id);

-- --------------------------------------------------------- notifications
create table if not exists public.notification_templates (
  id         uuid primary key default extensions.gen_random_uuid(),
  key        text not null unique check (key ~ '^[a-z0-9_]+$'),
  channel    public.notification_channel not null,
  name       text not null,
  subject    text,  -- email only
  body       text not null check (char_length(body) between 2 and 4000),
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (key, channel)
);

-- Outbox: rows are created by RPCs/triggers. Actual WhatsApp/email/SMS
-- sending needs a backend worker (Edge Function) — nothing here sends.
create table if not exists public.notifications (
  id                   uuid primary key default extensions.gen_random_uuid(),
  template_key         text,
  channel              public.notification_channel not null default 'in_app',
  recipient_profile_id uuid references public.profiles (id) on delete cascade,
  customer_id          uuid references public.customers (id) on delete set null,
  booking_id           uuid references public.bookings (id) on delete set null,
  recipient_address    text check (recipient_address is null or char_length(recipient_address) <= 320),
  title                text not null check (char_length(title) between 2 and 200),
  body                 text not null check (char_length(body) between 2 and 4000),
  payload              jsonb not null default '{}'::jsonb,
  status               public.notification_status not null default 'pending',
  dedupe_key           text unique,
  scheduled_for        timestamptz,
  sent_at              timestamptz,
  read_at              timestamptz,
  error                text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create index if not exists notifications_recipient_idx
  on public.notifications (recipient_profile_id, status, created_at desc);
create index if not exists notifications_queue_idx
  on public.notifications (status, scheduled_for) where status = 'pending';

-- --------------------------------------------------------------- reviews
-- Public only after approval. Anon cannot insert (no fake reviews).
create table if not exists public.reviews (
  id            uuid primary key default extensions.gen_random_uuid(),
  booking_id    uuid unique references public.bookings (id) on delete set null,
  customer_id   uuid references public.customers (id) on delete set null,
  service_id    uuid references public.services (id) on delete set null,
  display_name  text not null check (char_length(trim(display_name)) between 2 and 80),
  city          text check (city is null or char_length(city) <= 80),
  rating        int not null check (rating between 1 and 5),
  title         text check (title is null or char_length(title) <= 160),
  body          text not null check (char_length(trim(body)) between 2 and 2000),
  status        public.review_status not null default 'pending',
  is_featured   boolean not null default false,
  source        text not null default 'manual' check (char_length(source) <= 40),
  approved_by   uuid references public.profiles (id) on delete set null,
  approved_at   timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists reviews_public_idx
  on public.reviews (status, is_featured, created_at desc);

-- ------------------------------------------------------------- portfolio
create table if not exists public.portfolio_projects (
  id             uuid primary key default extensions.gen_random_uuid(),
  category_id    uuid references public.service_categories (id) on delete set null,
  service_id     uuid references public.services (id) on delete set null,
  title_en       text not null check (char_length(trim(title_en)) between 2 and 200),
  title_ar       text,
  description_en text check (description_en is null or char_length(description_en) <= 2000),
  description_ar text,
  city           text check (city is null or char_length(city) <= 80),
  completed_on   date,
  is_published   boolean not null default false,
  is_featured    boolean not null default false,
  sort_order     int not null default 0,
  created_by     uuid references public.profiles (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create table if not exists public.portfolio_images (
  id          uuid primary key default extensions.gen_random_uuid(),
  project_id  uuid not null references public.portfolio_projects (id) on delete cascade,
  storage_path text not null unique,  -- public 'portfolio' bucket path
  alt_en      text check (alt_en is null or char_length(alt_en) <= 300),
  alt_ar      text,
  is_cover    boolean not null default false,
  sort_order  int not null default 0,
  created_at  timestamptz not null default now()
);
create unique index if not exists portfolio_one_cover
  on public.portfolio_images (project_id) where is_cover;
create index if not exists portfolio_images_project_idx
  on public.portfolio_images (project_id, sort_order);

-- ---------------------------------------------------------------- photos
-- Customer-supplied photos for a booking (private bucket).
create table if not exists public.booking_photos (
  id                 uuid primary key default extensions.gen_random_uuid(),
  booking_id         uuid not null references public.bookings (id) on delete cascade,
  storage_path       text not null unique,  -- 'booking-photos/{booking_id}/...'
  photo_type         public.photo_type not null default 'customer',
  caption            text check (caption is null or char_length(caption) <= 500),
  uploaded_by        uuid references public.profiles (id) on delete set null,
  created_at         timestamptz not null default now()
);
create index if not exists booking_photos_booking_idx on public.booking_photos (booking_id);

-- Technician job photos: before / during / after (private bucket).
-- Never auto-published; portfolio use needs a separate approved copy.
create table if not exists public.job_photos (
  id            uuid primary key default extensions.gen_random_uuid(),
  booking_id    uuid not null references public.bookings (id) on delete cascade,
  assignment_id uuid references public.assignments (id) on delete set null,
  staff_id      uuid references public.staff (id) on delete set null,
  storage_path  text not null unique,  -- 'job-photos/{booking_id}/...'
  photo_type    public.photo_type not null default 'during',
  caption       text check (caption is null or char_length(caption) <= 500),
  uploaded_by   uuid references public.profiles (id) on delete set null,
  created_at    timestamptz not null default now()
);
create index if not exists job_photos_booking_idx on public.job_photos (booking_id, photo_type);

-- -------------------------------------------------------------- settings
create table if not exists public.site_settings (
  key         text primary key check (key ~ '^[a-z0-9_]+$'),
  value       jsonb not null,
  is_public   boolean not null default false,
  description text,
  updated_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- ----------------------------------------------------------- activity log
-- Append-only audit trail, written by triggers (security definer).
create table if not exists public.activity_logs (
  id            uuid primary key default extensions.gen_random_uuid(),
  actor_id      uuid references public.profiles (id) on delete set null,
  action        text not null check (char_length(action) <= 80),
  entity_type   text not null check (char_length(entity_type) <= 80),
  entity_id     text,
  old_data      jsonb,
  new_data      jsonb,
  metadata      jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now()
);
create index if not exists activity_logs_entity_idx
  on public.activity_logs (entity_type, entity_id, created_at desc);
create index if not exists activity_logs_actor_idx
  on public.activity_logs (actor_id, created_at desc);
