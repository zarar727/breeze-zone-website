-- Breeze Zone platform — 01: extensions, enums, sequences
-- Target: Supabase Postgres (public schema). No credentials in this repo.
-- Currency is AED everywhere; prices are quoted per job, never seeded.

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------- enums
do $$ begin
  create type public.app_role as enum ('admin', 'manager', 'accountant', 'technician');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.booking_status as enum (
    'pending',      -- received from website/WhatsApp, not yet confirmed
    'confirmed',    -- staff confirmed with the customer
    'assigned',     -- a technician is assigned
    'en_route',
    'in_progress',
    'completed',
    'cancelled',
    'no_show'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.booking_source as enum ('website', 'whatsapp', 'phone', 'email', 'admin', 'other');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.booking_priority as enum ('low', 'normal', 'high', 'urgent');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.assignment_status as enum (
    'assigned', 'accepted', 'en_route', 'in_progress', 'completed', 'cancelled'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.staff_status as enum ('active', 'inactive', 'on_leave');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.invoice_status as enum (
    'draft', 'issued', 'partially_paid', 'paid', 'overdue', 'void', 'cancelled'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.payment_method as enum ('cash', 'bank_transfer', 'card', 'cheque', 'other');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.payment_status as enum ('completed', 'refunded', 'void');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.expense_category as enum (
    'materials', 'tools', 'fuel_transport', 'salary', 'rent', 'utilities',
    'marketing', 'government_fees', 'other'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.notification_channel as enum ('in_app', 'whatsapp', 'email', 'sms');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.notification_status as enum ('pending', 'sent', 'failed', 'read', 'cancelled');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.review_status as enum ('pending', 'approved', 'rejected');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.photo_type as enum ('customer', 'before', 'during', 'after', 'other');
exception when duplicate_object then null; end $$;

-- ------------------------------------------------------------ sequences
-- Human-readable references: BZ-2026-000123 / BZ-INV-2026-000123
create sequence if not exists public.booking_reference_seq start with 1;
create sequence if not exists public.invoice_number_seq start with 1;
