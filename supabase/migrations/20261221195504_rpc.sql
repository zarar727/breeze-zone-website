-- Breeze Zone platform — 05: RPC functions
-- create_booking() is the ONLY way an anonymous visitor can create a
-- booking. It validates input, forces status 'pending' (never auto-
-- confirmed), generates the reference, queues notifications and is safe
-- to retry with the same dedupe token.
-- NOTE: add CAPTCHA + rate limiting in front of this RPC (Edge Function
-- or Cloudflare) before exposing it publicly — SQL cannot see client IPs.

create or replace function public.create_booking(
  p_full_name         text,
  p_phone             text,
  p_description       text,
  p_city              text,
  p_whatsapp          text default null,
  p_email             text default null,
  p_area              text default null,
  p_address           text default null,
  p_service_slug      text default null,
  p_category_slug     text default null,
  p_preferred_date    date default null,
  p_preferred_time_from time default null,
  p_preferred_time_to   time default null,
  p_dedupe_token      uuid default null,
  p_consent           boolean default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name     text := trim(coalesce(p_full_name, ''));
  v_phone    text := trim(coalesce(p_phone, ''));
  v_desc     text := trim(coalesce(p_description, ''));
  v_city     text;
  v_service  public.services%rowtype;
  v_category_id uuid;
  v_customer_id uuid;
  v_booking  public.bookings%rowtype;
  v_today    date := (now() at time zone 'Asia/Dubai')::date;
begin
  -- ---------------------------------------------------------- validate
  if char_length(v_name) not between 2 and 120 then
    raise exception 'Please enter your full name' using errcode = 'check_violation';
  end if;
  if v_phone !~ '^\+?[0-9 ()-]{7,20}$'
     or char_length(regexp_replace(v_phone, '[^0-9]', '', 'g')) not between 7 and 15 then
    raise exception 'Please enter a valid phone number' using errcode = 'check_violation';
  end if;
  if p_consent is distinct from true then
    raise exception 'Consent is required to submit a booking'
      using errcode = 'check_violation';
  end if;
  if p_whatsapp is not null and trim(p_whatsapp) <> ''
     and trim(p_whatsapp) !~ '^\+?[0-9 ()-]{7,20}$' then
    raise exception 'Please enter a valid WhatsApp number' using errcode = 'check_violation';
  end if;
  if p_email is not null and trim(p_email) <> ''
     and trim(p_email) !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Please enter a valid email address' using errcode = 'check_violation';
  end if;
  if char_length(v_desc) not between 5 and 2000 then
    raise exception 'Please describe the problem (5-2000 characters)'
      using errcode = 'check_violation';
  end if;

  -- Confirmed service areas only when a city is supplied. The website
  -- form collects area/address instead; staff confirm the city.
  if p_city is not null and trim(p_city) <> '' then
    v_city := case lower(trim(p_city))
                when 'al ain'    then 'Al Ain'
                when 'abu dhabi' then 'Abu Dhabi'
                else null end;
    if v_city is null then
      raise exception 'Service is currently available in Al Ain and Abu Dhabi'
        using errcode = 'check_violation';
    end if;
  end if;

  if p_preferred_date is not null
     and (p_preferred_date < v_today or p_preferred_date > v_today + 90) then
    raise exception 'Preferred date must be within the next 90 days'
      using errcode = 'check_violation';
  end if;
  if p_preferred_time_from is not null and p_preferred_time_to is not null
     and p_preferred_time_to <= p_preferred_time_from then
    raise exception 'Preferred end time must be after start time'
      using errcode = 'check_violation';
  end if;

  if p_service_slug is not null and trim(p_service_slug) <> '' then
    select * into v_service from public.services
    where slug = trim(p_service_slug) and is_active;
    if not found then
      raise exception 'Selected service is not available'
        using errcode = 'check_violation';
    end if;
    v_category_id := v_service.category_id;
  elsif p_category_slug is not null and trim(p_category_slug) <> '' then
    select id into v_category_id from public.service_categories
    where slug = trim(p_category_slug) and is_active;
    if v_category_id is null then
      raise exception 'Selected service category is not available'
        using errcode = 'check_violation';
    end if;
  end if;

  -- ------------------------------------------------------------ dedupe
  if p_dedupe_token is not null then
    perform pg_advisory_xact_lock(hashtext(p_dedupe_token::text));
    select * into v_booking from public.bookings
    where dedupe_token = p_dedupe_token;
    if found then
      return jsonb_build_object(
        'booking_id', v_booking.id,
        'reference',  v_booking.reference,
        'status',     v_booking.status,
        'created',    false);
    end if;
  end if;

  -- Light spam brake: max 5 new bookings per phone per hour.
  -- (Dedupe retries above return before this check.)
  if (select count(*) from public.bookings b
      join public.customers c on c.id = b.customer_id
      where c.phone = v_phone and b.created_at > now() - interval '1 hour') >= 5 then
    raise exception 'Too many requests from this phone number, please try again later or contact us on WhatsApp'
      using errcode = 'check_violation';
  end if;

  -- --------------------------------------------- customer (reuse by phone)
  select id into v_customer_id from public.customers
  where phone = v_phone order by created_at desc limit 1;

  if v_customer_id is null then
    insert into public.customers
      (full_name, phone, whatsapp, email, city, area, address)
    values (
      v_name, v_phone,
      nullif(trim(coalesce(p_whatsapp, '')), ''),
      nullif(trim(coalesce(p_email, '')), ''),
      v_city,
      nullif(trim(coalesce(p_area, '')), ''),
      nullif(trim(coalesce(p_address, '')), ''))
    returning id into v_customer_id;
  else
    -- Fill gaps only; an anonymous submit must not overwrite staff data.
    update public.customers set
      whatsapp = coalesce(whatsapp, nullif(trim(coalesce(p_whatsapp, '')), '')),
      email    = coalesce(email,    nullif(trim(coalesce(p_email, '')), ''))
    where id = v_customer_id;
  end if;

  -- ------------------------------------------------------------ booking
  insert into public.bookings (
    customer_id, service_id, category_id, status, source, description,
    city, area, address, preferred_date,
    preferred_time_from, preferred_time_to, dedupe_token, consent_at)
  values (
    v_customer_id, v_service.id, v_category_id, 'pending', 'website',
    v_desc, v_city,
    nullif(trim(coalesce(p_area, '')), ''),
    nullif(trim(coalesce(p_address, '')), ''),
    p_preferred_date, p_preferred_time_from, p_preferred_time_to,
    p_dedupe_token, now())
  returning * into v_booking;

  -- ------------------------------------------------------- notifications
  -- In-app alert for every active admin/manager.
  insert into public.notifications
    (template_key, channel, recipient_profile_id, customer_id, booking_id,
     title, body, payload, dedupe_key)
  select 'booking_received_admin', 'in_app', p.id, v_customer_id, v_booking.id,
         'New booking ' || v_booking.reference,
         v_name || ' requested a service'
           || coalesce(' in ' || v_city, '')
           || '. Status: pending confirmation.',
         jsonb_build_object('reference', v_booking.reference,
                            'city', v_city, 'phone', v_phone),
         'booking_created:' || v_booking.id || ':' || p.id
  from public.profiles p
  where p.is_active and p.role in ('admin', 'manager');

  -- Nobody to notify yet (fresh install): keep one queued row visible.
  if not exists (
    select 1 from public.notifications
    where booking_id = v_booking.id and channel = 'in_app'
  ) then
    insert into public.notifications
      (template_key, channel, customer_id, booking_id, title, body, payload,
       dedupe_key)
    values ('booking_received_admin', 'in_app', v_customer_id, v_booking.id,
            'New booking ' || v_booking.reference,
            v_name || ' requested a service'
              || coalesce(' in ' || v_city, '')
              || '. Status: pending confirmation.',
            jsonb_build_object('reference', v_booking.reference, 'city', v_city),
            'booking_created:' || v_booking.id || ':unassigned');
  end if;

  -- Customer acknowledgement queued for the WhatsApp sender worker.
  -- Wording must stay "received / pending", never "confirmed".
  insert into public.notifications
    (template_key, channel, customer_id, booking_id, recipient_address,
     title, body, payload, dedupe_key)
  values (
    'booking_received', 'whatsapp', v_customer_id, v_booking.id,
    coalesce(nullif(trim(coalesce(p_whatsapp, '')), ''), v_phone),
    'Booking received ' || v_booking.reference,
    'Thank you, ' || v_name || '. We received your request ('
      || v_booking.reference
      || '). Our team will contact you to confirm the time and price.',
    jsonb_build_object('reference', v_booking.reference, 'name', v_name),
    'booking_received:' || v_booking.id);

  return jsonb_build_object(
    'booking_id', v_booking.id,
    'reference',  v_booking.reference,
    'status',     v_booking.status,
    'created',    true);
end $$;

revoke all on function public.create_booking(
  text, text, text, text, text, text, text, text, text, text,
  date, time, time, uuid, boolean) from public;
grant execute on function public.create_booking(
  text, text, text, text, text, text, text, text, text, text,
  date, time, time, uuid, boolean) to anon, authenticated;

-- ---------------------------------------------------------- assign job
create or replace function public.assign_booking(
  p_booking_id uuid,
  p_staff_id   uuid,
  p_note       text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking public.bookings%rowtype;
  v_staff   public.staff%rowtype;
  v_assignment_id uuid;
begin
  if not public.has_role(array['admin','manager']::public.app_role[]) then
    raise exception 'Only admin or manager can assign jobs'
      using errcode = 'insufficient_privilege';
  end if;

  select * into v_booking from public.bookings where id = p_booking_id;
  if not found then
    raise exception 'Booking not found' using errcode = 'no_data_found';
  end if;
  if v_booking.status in ('completed', 'cancelled', 'no_show') then
    raise exception 'Cannot assign a % booking', v_booking.status
      using errcode = 'check_violation';
  end if;

  select * into v_staff from public.staff where id = p_staff_id;
  if not found or v_staff.status <> 'active' then
    raise exception 'Technician is not active' using errcode = 'check_violation';
  end if;

  begin
    insert into public.assignments (booking_id, staff_id, assigned_by, notes)
    values (p_booking_id, p_staff_id, auth.uid(), p_note)
    returning id into v_assignment_id;
  exception when unique_violation then
    raise exception 'This technician is already assigned to the booking'
      using errcode = 'unique_violation';
  end;
  -- Overlap / time-off is enforced by the assignment_overlap trigger.

  if v_booking.status in ('pending', 'confirmed') then
    perform set_config('app.status_note',
      coalesce(p_note, 'Assigned to ' || v_staff.full_name), true);
    update public.bookings set status = 'assigned' where id = p_booking_id;
  end if;

  if v_staff.profile_id is not null then
    insert into public.notifications
      (template_key, channel, recipient_profile_id, booking_id,
       title, body, payload, dedupe_key)
    values ('technician_assigned', 'in_app', v_staff.profile_id, p_booking_id,
            'New job ' || v_booking.reference,
            'You were assigned to job ' || v_booking.reference
              || ' in ' || v_booking.city || '.',
            jsonb_build_object('reference', v_booking.reference),
            'assignment:' || v_assignment_id);
  end if;

  return jsonb_build_object(
    'assignment_id', v_assignment_id,
    'booking_id', p_booking_id,
    'staff_id', p_staff_id);
end $$;

revoke all on function public.assign_booking(uuid, uuid, text) from public;
grant execute on function public.assign_booking(uuid, uuid, text)
  to authenticated;

-- ------------------------------------------- technician job status RPC
-- Technicians move only their own job forward:
--   assigned --(accept)--> assigned(accepted) --> en_route
--            --> in_progress --> completed
-- Admin/manager may also use it (and may cancel).
create or replace function public.technician_update_job_status(
  p_booking_id uuid,
  p_new_status public.booking_status,
  p_note       text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking public.bookings%rowtype;
  v_is_manager boolean := public.has_role(
    array['admin','manager']::public.app_role[]);
  v_staff_id uuid := public.current_staff_id();
  v_assignment_status public.assignment_status;
begin
  select * into v_booking from public.bookings where id = p_booking_id;
  if not found then
    raise exception 'Booking not found' using errcode = 'no_data_found';
  end if;

  if not v_is_manager then
    if not public.has_role(array['technician']::public.app_role[])
       or v_staff_id is null
       or not public.is_assigned_to_booking(p_booking_id) then
      raise exception 'You are not assigned to this job'
        using errcode = 'insufficient_privilege';
    end if;
  end if;

  -- Accept: booking stays 'assigned', assignment becomes 'accepted'.
  if p_new_status = 'assigned' and v_booking.status = 'assigned'
     and not v_is_manager then
    update public.assignments
    set status = 'accepted', responded_at = now()
    where booking_id = p_booking_id and staff_id = v_staff_id
      and status = 'assigned';
    if not found then
      raise exception 'Job was already accepted or is no longer assigned to you'
        using errcode = 'check_violation';
    end if;
    insert into public.booking_status_history
      (booking_id, old_status, new_status, changed_by, note)
    values (p_booking_id, 'assigned', 'assigned', auth.uid(),
            coalesce(p_note, 'Technician accepted the job'));
    return jsonb_build_object('booking_id', p_booking_id,
                              'reference', v_booking.reference,
                              'status', 'assigned',
                              'assignment_status', 'accepted');
  end if;

  if not (
       (v_booking.status in ('confirmed', 'assigned')
          and p_new_status in ('en_route', 'in_progress'))
    or (v_booking.status = 'en_route'    and p_new_status = 'in_progress')
    or (v_booking.status = 'in_progress' and p_new_status = 'completed')
    or (v_is_manager and p_new_status = 'cancelled'
          and v_booking.status not in ('completed', 'cancelled'))
  ) then
    raise exception 'Cannot move job from % to %', v_booking.status, p_new_status
      using errcode = 'check_violation';
  end if;

  v_assignment_status := case p_new_status
    when 'en_route'    then 'en_route'::public.assignment_status
    when 'in_progress' then 'in_progress'::public.assignment_status
    when 'completed'   then 'completed'::public.assignment_status
    when 'cancelled'   then 'cancelled'::public.assignment_status
  end;

  perform set_config('app.status_note', coalesce(p_note, ''), true);
  update public.bookings
  set status = p_new_status,
      cancellation_reason = case when p_new_status = 'cancelled'
                                 then coalesce(p_note, cancellation_reason)
                                 else cancellation_reason end
  where id = p_booking_id;

  update public.assignments
  set status = v_assignment_status,
      responded_at = coalesce(responded_at, now())
  where booking_id = p_booking_id
    and status not in ('cancelled', 'completed')
    and (v_is_manager or staff_id = v_staff_id);

  insert into public.notifications
    (template_key, channel, recipient_profile_id, booking_id, title, body,
     payload)
  select 'job_status_changed', 'in_app', p.id, p_booking_id,
         'Job ' || v_booking.reference || ' is now ' || p_new_status,
         'Booking ' || v_booking.reference || ' moved from '
           || v_booking.status || ' to ' || p_new_status || '.',
         jsonb_build_object('reference', v_booking.reference,
                            'status', p_new_status)
  from public.profiles p
  where p.is_active and p.role in ('admin', 'manager')
    and p.id <> auth.uid();

  return jsonb_build_object('booking_id', p_booking_id,
                            'reference', v_booking.reference,
                            'status', p_new_status);
end $$;

revoke all on function public.technician_update_job_status(
  uuid, public.booking_status, text) from public;
grant execute on function public.technician_update_job_status(
  uuid, public.booking_status, text) to authenticated;

-- --------------------------------- website form contract (docs/SETUP.md)
-- assets/booking.js calls this exact signature. It validates the form
-- allowlists, delegates to create_booking() above, stores the extra form
-- fields, and returns a one-photo upload token (only its SHA-256 hash is
-- stored, 30-minute expiry; see the anon INSERT policy in migration 06).
-- A retry with the same idempotency key returns the original booking and
-- a freshly rotated token (the previous token stops working).
create or replace function public.create_booking(
  p_idempotency_key uuid,
  p_service         text,
  p_customer_name   text,
  p_phone           text,
  p_email           text default null,
  p_property_type   text default null,
  p_area            text default null,
  p_address         text default null,
  p_preferred_date  date default null,
  p_preferred_time  text default null,
  p_message         text default null,
  p_consent         boolean default null,
  p_locale          text default 'en',
  p_source          text default 'website'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_category_slug text;
  v_service_slug  text;
  v_time          time;
  v_result        jsonb;
  v_token         text;
begin
  if p_consent is distinct from true then
    raise exception 'Consent is required to submit a booking'
      using errcode = 'check_violation';
  end if;
  if coalesce(p_source, 'website') <> 'website' then
    raise exception 'Invalid source' using errcode = 'check_violation';
  end if;
  if coalesce(p_locale, 'en') not in ('en', 'ar') then
    raise exception 'Invalid language' using errcode = 'check_violation';
  end if;
  if p_property_type is not null and trim(p_property_type) <> ''
     and trim(p_property_type) not in
       ('apartment','villa','office','shop','warehouse','other') then
    raise exception 'Invalid property type' using errcode = 'check_violation';
  end if;
  if char_length(coalesce(p_message, '')) > 2000
     or char_length(coalesce(p_area, '')) > 120
     or char_length(coalesce(p_address, '')) > 500 then
    raise exception 'One of the fields is too long'
      using errcode = 'check_violation';
  end if;
  if p_preferred_time is not null and trim(p_preferred_time) <> '' then
    if trim(p_preferred_time) !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
      raise exception 'Invalid preferred time' using errcode = 'check_violation';
    end if;
    v_time := trim(p_preferred_time)::time;
  end if;

  -- Form service values map to the six confirmed categories; the exact
  -- requested value is kept on the booking. No sub-services are seeded.
  v_category_slug := case trim(coalesce(p_service, ''))
    when 'ac-install-split'          then 'ac'
    when 'ac-install-ducted-package' then 'ac'
    when 'ac-repair'                 then 'ac'
    when 'ac-amc'                    then 'ac'
    when 'chiller-cooling'           then 'ac'
    when 'gas-refill-leak'           then 'ac'
    when 'thermostat'                then 'ac'
    when 'ac-cleaning'               then 'ac'
    when 'ventilation-install'       then 'ventilation-ducting'
    when 'exhaust-fans'              then 'ventilation-ducting'
    when 'fresh-air'                 then 'ventilation-ducting'
    when 'duct-cleaning'             then 'ventilation-ducting'
    when 'air-balancing'             then 'ventilation-ducting'
    when 'kitchen-ventilation'       then 'ventilation-ducting'
    when 'electrical'                then 'electrical'
    when 'plumbing'                  then 'plumbing'
    when 'water-heater'              then 'plumbing'
    when 'painting'                  then 'painting'
    when 'false-ceiling'             then 'painting'
    when 'handyman'                  then 'handyman'
    when 'drilling-fixing'           then 'handyman'
    when 'other'                     then null
    else 'INVALID' end;
  if v_category_slug = 'INVALID' then
    raise exception 'Selected service is not available'
      using errcode = 'check_violation';
  end if;
  if trim(p_service) in ('electrical','plumbing','painting','handyman') then
    v_service_slug := trim(p_service);
  end if;

  v_result := public.create_booking(
    p_full_name := p_customer_name,
    p_phone := p_phone,
    p_description := coalesce(nullif(trim(coalesce(p_message, '')), ''),
                              'Service request: ' || trim(p_service)),
    p_city := null,
    p_email := p_email,
    p_area := p_area,
    p_address := p_address,
    p_service_slug := v_service_slug,
    p_category_slug := case when v_service_slug is null
                            then v_category_slug end,
    p_preferred_date := p_preferred_date,
    p_preferred_time_from := v_time,
    p_dedupe_token := p_idempotency_key,
    p_consent := true);

  v_token := encode(extensions.gen_random_bytes(24), 'hex');
  -- Extra form fields are written once, on creation; an idempotent
  -- retry must not overwrite them. The token always rotates.
  update public.bookings
  set requested_service = case when (v_result ->> 'created')::boolean
                               then trim(p_service) else requested_service end,
      property_type = case when (v_result ->> 'created')::boolean
                           then nullif(trim(coalesce(p_property_type, '')), '')
                           else property_type end,
      locale = case when (v_result ->> 'created')::boolean
                    then coalesce(p_locale, 'en') else locale end,
      upload_token_hash = encode(sha256(v_token::bytea), 'hex'),
      upload_token_expires_at = now() + interval '30 minutes'
  where id = (v_result ->> 'booking_id')::uuid;

  return v_result || jsonb_build_object('upload_token', v_token);
end $$;

revoke all on function public.create_booking(
  uuid, text, text, text, text, text, text, text, date, text, text,
  boolean, text, text) from public;
grant execute on function public.create_booking(
  uuid, text, text, text, text, text, text, text, date, text, text,
  boolean, text, text) to anon, authenticated;

-- --------------------------- technician alias used by technician.js
create or replace function public.update_assignment_status(
  p_assignment_id uuid,
  p_status        text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking_id uuid;
  v_status public.booking_status;
begin
  select booking_id into v_booking_id
  from public.assignments where id = p_assignment_id;
  if v_booking_id is null then
    raise exception 'Assignment not found' using errcode = 'no_data_found';
  end if;
  v_status := case lower(trim(coalesce(p_status, '')))
    when 'accepted'    then 'assigned'::public.booking_status
    when 'on_the_way'  then 'en_route'::public.booking_status
    when 'en_route'    then 'en_route'::public.booking_status
    when 'in_progress' then 'in_progress'::public.booking_status
    when 'completed'   then 'completed'::public.booking_status
    else null end;
  if v_status is null then
    raise exception 'Invalid status %', p_status
      using errcode = 'check_violation';
  end if;
  -- Assignment/ownership/transition checks live in the delegate.
  return public.technician_update_job_status(v_booking_id, v_status);
end $$;

revoke all on function public.update_assignment_status(uuid, text) from public;
grant execute on function public.update_assignment_status(uuid, text)
  to authenticated;
