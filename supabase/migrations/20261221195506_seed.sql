-- Breeze Zone platform — 07: seed (confirmed facts only)
-- The six existing service categories from the live website. No prices
-- (quoted on WhatsApp/email), no Arabic text until the brothers proofread
-- it, no reviews/portfolio/testimonials invented. Idempotent.

insert into public.service_categories (slug, name_en, description_en, sort_order)
values
  ('ac',                 'AC',                  'Air conditioning services.',        1),
  ('ventilation-ducting','Ventilation Ducting', 'Ventilation and ducting services.', 2),
  ('plumbing',           'Plumbing',            'Plumbing services.',                3),
  ('electrical',         'Electrical',          'Electrical services.',              4),
  ('painting',           'Painting',            'Painting services.',                5),
  ('handyman',           'Handyman',            'Handyman and general repair services.', 6)
on conflict (slug) do update
  set name_en = excluded.name_en,
      sort_order = excluded.sort_order;
-- description_en / name_ar are left untouched on re-run so staff edits
-- and proofread Arabic are never overwritten by re-seeding.

-- One bookable service per category to start; staff add sub-services
-- (with prices only if they decide to publish them) from the dashboard.
insert into public.services (category_id, slug, name_en, description_en, sort_order)
select c.id, c.slug, c.name_en, c.description_en, c.sort_order
from public.service_categories c
where c.slug in ('ac','ventilation-ducting','plumbing',
                 'electrical','painting','handyman')
on conflict (slug) do nothing;

insert into public.site_settings (key, value, is_public, description)
values
  ('business_name', '"Breeze Zone Building Maintenance L.L.C"'::jsonb, true,
   'Legal business name'),
  ('currency', '"AED"'::jsonb, true, 'All prices and invoices are in AED'),
  ('timezone', '"Asia/Dubai"'::jsonb, true, 'Display timezone'),
  ('service_areas', '["Al Ain", "Abu Dhabi"]'::jsonb, true,
   'Confirmed service areas; create_booking() enforces these'),
  ('prices_published', 'false'::jsonb, true,
   'Prices are quoted on WhatsApp/email, not shown on the website'),
  ('quote_note',
   '"Price is confirmed after inspection, on WhatsApp or email."'::jsonb, true,
   'Shown instead of a price')
on conflict (key) do nothing;

-- English templates only; Arabic versions after proofreading.
-- Placeholders: {{name}} {{reference}} {{city}} {{status}} {{amount_aed}}
insert into public.notification_templates (key, channel, name, body)
values
  ('booking_received', 'whatsapp', 'Booking received (customer)',
   'Thank you, {{name}}. We received your request ({{reference}}). '
   || 'Our team will contact you to confirm the time and price.'),
  ('booking_received_admin', 'in_app', 'New booking (staff)',
   'New booking {{reference}} in {{city}} is pending confirmation.'),
  ('booking_confirmed', 'whatsapp', 'Booking confirmed (customer)',
   'Hello {{name}}, your booking {{reference}} is confirmed. '
   || 'Our team will contact you before arrival.'),
  ('technician_assigned', 'in_app', 'Job assigned (technician)',
   'You were assigned to job {{reference}} in {{city}}.'),
  ('job_status_changed', 'in_app', 'Job status changed (staff)',
   'Booking {{reference}} is now {{status}}.'),
  ('job_completed', 'whatsapp', 'Job completed (customer)',
   'Hello {{name}}, your job {{reference}} is completed. Thank you.'),
  ('invoice_issued', 'whatsapp', 'Invoice issued (customer)',
   'Hello {{name}}, invoice for booking {{reference}} is AED {{amount_aed}}.'),
  ('payment_received', 'whatsapp', 'Payment received (customer)',
   'Hello {{name}}, we received AED {{amount_aed}} for {{reference}}. Thank you.')
on conflict (key, channel) do nothing;
