-- Breeze Zone platform — 03: helper functions and triggers
-- Helper functions are SECURITY DEFINER so RLS policies can call them
-- without recursive policy checks. They only ever read the caller's own
-- profile/staff row and return a boolean/role — no data leaks.

create or replace function public.current_role()
returns public.app_role
language sql stable security definer set search_path = public
as $$
  select role from public.profiles
  where id = auth.uid() and is_active
$$;

create or replace function public.has_role(roles public.app_role[])
returns boolean
language sql stable security definer set search_path = public
as $$
  select coalesce(public.current_role() = any (roles), false)
$$;

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$ select public.has_role(array['admin']::public.app_role[]) $$;

create or replace function public.is_active_staff()
returns boolean
language sql stable security definer set search_path = public
as $$ select public.current_role() is not null $$;

create or replace function public.current_staff_id()
returns uuid
language sql stable security definer set search_path = public
as $$
  select s.id from public.staff s
  join public.profiles p on p.id = s.profile_id
  where s.profile_id = auth.uid() and p.is_active
$$;

-- True when the caller is the technician assigned to this booking.
create or replace function public.is_assigned_to_booking(p_booking_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1
    from public.assignments a
    join public.staff s on s.id = a.staff_id
    join public.profiles p on p.id = s.profile_id
    where a.booking_id = p_booking_id
      and s.profile_id = auth.uid()
      and p.is_active
      and a.status <> 'cancelled'
  )
$$;

revoke all on function public.current_role() from public;
revoke all on function public.has_role(public.app_role[]) from public;
revoke all on function public.is_admin() from public;
revoke all on function public.is_active_staff() from public;
revoke all on function public.current_staff_id() from public;
revoke all on function public.is_assigned_to_booking(uuid) from public;
grant execute on function public.current_role() to authenticated;
grant execute on function public.has_role(public.app_role[]) to authenticated;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.is_active_staff() to authenticated;
grant execute on function public.current_staff_id() to authenticated;
grant execute on function public.is_assigned_to_booking(uuid) to authenticated;

-- ------------------------------------------------------------ updated_at
create or replace function public.tg_set_updated_at()
returns trigger language plpgsql set search_path = public
as $$ begin new.updated_at := now(); return new; end $$;

do $$
declare t text;
begin
  foreach t in array array[
    'profiles','customers','service_categories','services','staff',
    'bookings','assignments','invoices','invoice_items','payments',
    'expenses','notification_templates','notifications','reviews',
    'portfolio_projects','site_settings'
  ] loop
    execute format('drop trigger if exists set_updated_at on public.%I', t);
    execute format(
      'create trigger set_updated_at before update on public.%I
       for each row execute function public.tg_set_updated_at()', t);
  end loop;
end $$;

-- ------------------------------------------------- reference generation
create or replace function public.tg_booking_reference()
returns trigger language plpgsql set search_path = public
as $$
begin
  if new.reference is null or trim(new.reference) = '' then
    new.reference := 'BZ-'
      || to_char(now() at time zone 'Asia/Dubai', 'YYYY') || '-'
      || lpad(nextval('public.booking_reference_seq')::text, 6, '0');
  end if;
  return new;
end $$;

drop trigger if exists booking_reference on public.bookings;
create trigger booking_reference before insert on public.bookings
  for each row execute function public.tg_booking_reference();

create or replace function public.tg_invoice_number()
returns trigger language plpgsql set search_path = public
as $$
begin
  if new.invoice_number is null or trim(new.invoice_number) = '' then
    new.invoice_number := 'BZ-INV-'
      || to_char(now() at time zone 'Asia/Dubai', 'YYYY') || '-'
      || lpad(nextval('public.invoice_number_seq')::text, 6, '0');
  end if;
  return new;
end $$;

drop trigger if exists invoice_number on public.invoices;
create trigger invoice_number before insert on public.invoices
  for each row execute function public.tg_invoice_number();

-- ------------------------------------------- booking status bookkeeping
create or replace function public.tg_booking_status_stamps()
returns trigger language plpgsql set search_path = public
as $$
begin
  if new.status = 'confirmed' and new.confirmed_at is null then
    new.confirmed_at := now();
  elsif new.status = 'completed' and new.completed_at is null then
    new.completed_at := now();
  elsif new.status = 'cancelled' and new.cancelled_at is null then
    new.cancelled_at := now();
  end if;
  return new;
end $$;

drop trigger if exists booking_status_stamps on public.bookings;
create trigger booking_status_stamps before insert or update of status
  on public.bookings for each row
  execute function public.tg_booking_status_stamps();

-- History row for every status change. RPCs may pass a note via
-- set_config('app.status_note', '...', true) inside the transaction.
create or replace function public.tg_booking_status_history()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'INSERT' or old.status is distinct from new.status then
    insert into public.booking_status_history
      (booking_id, old_status, new_status, changed_by, note)
    values (
      new.id,
      case when tg_op = 'INSERT' then null else old.status end,
      new.status,
      auth.uid(),
      nullif(current_setting('app.status_note', true), '')
    );
  end if;
  return new;
end $$;

drop trigger if exists booking_status_history on public.bookings;
create trigger booking_status_history after insert or update of status
  on public.bookings for each row
  execute function public.tg_booking_status_history();

-- ------------------------------------------------------- invoice totals
-- Single place that derives tax/total/balance/status from subtotal,
-- discount, tax rate and amount paid. Item/payment triggers only update
-- subtotal_aed / amount_paid_aed; this BEFORE trigger does the rest.
create or replace function public.tg_invoice_totals()
returns trigger language plpgsql set search_path = public
as $$
declare v_discount numeric(12,2) := least(new.discount_aed, new.subtotal_aed);
begin
  -- Keep the entered discount; cap only its effect on the totals so a
  -- discount entered before items exist is not lost.
  new.tax_amount_aed := round(
    (new.subtotal_aed - v_discount) * new.tax_rate_percent / 100, 2);
  new.total_aed := new.subtotal_aed - v_discount + new.tax_amount_aed;
  new.balance_due_aed := new.total_aed - new.amount_paid_aed;

  if new.status not in ('draft', 'void', 'cancelled') then
    if new.total_aed > 0 and new.balance_due_aed <= 0 then
      new.status := 'paid';
    elsif new.amount_paid_aed > 0 then
      new.status := 'partially_paid';
    elsif new.due_date is not null
          and new.due_date < (now() at time zone 'Asia/Dubai')::date then
      new.status := 'overdue';
    else
      new.status := 'issued';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists invoice_totals on public.invoices;
create trigger invoice_totals before insert or update on public.invoices
  for each row execute function public.tg_invoice_totals();

create or replace function public.tg_invoice_items_recalc()
returns trigger language plpgsql security definer set search_path = public
as $$
declare v_invoice_id uuid := coalesce(new.invoice_id, old.invoice_id);
        v_status public.invoice_status;
begin
  select status into v_status from public.invoices where id = v_invoice_id;
  if v_status in ('void', 'cancelled') then
    raise exception 'Cannot change items on a % invoice', v_status
      using errcode = 'check_violation';
  end if;
  update public.invoices i
  set subtotal_aed = coalesce((
        select sum(line_total_aed) from public.invoice_items
        where invoice_id = v_invoice_id), 0)
  where i.id = v_invoice_id;
  return coalesce(new, old);
end $$;

drop trigger if exists invoice_items_recalc on public.invoice_items;
create trigger invoice_items_recalc
  after insert or update or delete on public.invoice_items
  for each row execute function public.tg_invoice_items_recalc();

create or replace function public.tg_payments_recalc()
returns trigger language plpgsql security definer set search_path = public
as $$
declare v_invoice_id uuid := coalesce(new.invoice_id, old.invoice_id);
        v_status public.invoice_status;
begin
  select status into v_status from public.invoices where id = v_invoice_id;
  if tg_op = 'INSERT' and v_status in ('void', 'cancelled', 'draft') then
    raise exception 'Cannot record a payment on a % invoice', v_status
      using errcode = 'check_violation';
  end if;
  update public.invoices i
  set amount_paid_aed = greatest(coalesce((
        select sum(case status
                     when 'completed' then amount_aed
                     when 'refunded'  then -amount_aed
                     else 0 end)
        from public.payments where invoice_id = v_invoice_id), 0), 0)
  where i.id = v_invoice_id;
  return coalesce(new, old);
end $$;

drop trigger if exists payments_recalc on public.payments;
create trigger payments_recalc
  after insert or update or delete on public.payments
  for each row execute function public.tg_payments_recalc();

-- ------------------------------------------- assignment overlap checks
-- A technician cannot be on two live jobs at overlapping scheduled times,
-- and cannot be assigned during recorded time off. Bookings without a
-- scheduled window are skipped (they are not time-committed yet).
create or replace function public.check_staff_overlap(
  p_staff_id uuid, p_booking_id uuid,
  p_start timestamptz, p_end timestamptz)
returns void language plpgsql stable security definer set search_path = public
as $$
begin
  if p_start is null or p_end is null then return; end if;

  if exists (
    select 1
    from public.assignments a
    join public.bookings b on b.id = a.booking_id
    where a.staff_id = p_staff_id
      and a.booking_id <> p_booking_id
      and a.status not in ('cancelled', 'completed')
      and b.status not in ('cancelled', 'completed', 'no_show')
      and b.scheduled_start is not null and b.scheduled_end is not null
      and tstzrange(b.scheduled_start, b.scheduled_end)
          && tstzrange(p_start, p_end)
  ) then
    raise exception 'Technician already has a job overlapping this time'
      using errcode = 'exclusion_violation';
  end if;

  if exists (
    select 1 from public.staff_time_off t
    where t.staff_id = p_staff_id
      and tstzrange(t.starts_at, t.ends_at) && tstzrange(p_start, p_end)
  ) then
    raise exception 'Technician is on time off during this period'
      using errcode = 'exclusion_violation';
  end if;
end $$;

revoke all on function public.check_staff_overlap(uuid, uuid, timestamptz, timestamptz) from public;

create or replace function public.tg_assignment_overlap()
returns trigger language plpgsql security definer set search_path = public
as $$
declare v_start timestamptz; v_end timestamptz;
begin
  if new.status not in ('cancelled', 'completed') then
    select scheduled_start, scheduled_end into v_start, v_end
    from public.bookings where id = new.booking_id;
    perform public.check_staff_overlap(new.staff_id, new.booking_id, v_start, v_end);
  end if;
  return new;
end $$;

drop trigger if exists assignment_overlap on public.assignments;
create trigger assignment_overlap before insert or update
  on public.assignments for each row
  execute function public.tg_assignment_overlap();

-- Rescheduling a booking re-checks every live assignment on it.
create or replace function public.tg_booking_reschedule_overlap()
returns trigger language plpgsql security definer set search_path = public
as $$
declare r record;
begin
  if new.scheduled_start is distinct from old.scheduled_start
     or new.scheduled_end is distinct from old.scheduled_end then
    for r in
      select staff_id from public.assignments
      where booking_id = new.id and status not in ('cancelled', 'completed')
    loop
      perform public.check_staff_overlap(
        r.staff_id, new.id, new.scheduled_start, new.scheduled_end);
    end loop;
  end if;
  return new;
end $$;

drop trigger if exists booking_reschedule_overlap on public.bookings;
create trigger booking_reschedule_overlap before update
  on public.bookings for each row
  execute function public.tg_booking_reschedule_overlap();

-- ---------------------------------------------------------- activity log
create or replace function public.tg_activity_log()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  insert into public.activity_logs
    (actor_id, action, entity_type, entity_id, old_data, new_data)
  values (
    auth.uid(),
    lower(tg_op),
    tg_table_name,
    coalesce((to_jsonb(new) ->> 'id'), (to_jsonb(old) ->> 'id')),
    case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end,
    case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end
  );
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  foreach t in array array[
    'profiles','customers','staff','service_categories','services',
    'bookings','assignments','invoices','payments','expenses',
    'reviews','portfolio_projects','site_settings'
  ] loop
    execute format('drop trigger if exists activity_log on public.%I', t);
    execute format(
      'create trigger activity_log after insert or update or delete
       on public.%I for each row execute function public.tg_activity_log()', t);
  end loop;
end $$;

-- ------------------------------------------- profile privilege guard
-- A signed-in user can never change their own role/active flag, and an
-- admin cannot demote/deactivate themselves (lockout protection).
-- Direct SQL (SQL editor / service role, auth.uid() is null) is exempt so
-- the first admin can be created — see README.
create or replace function public.tg_profile_guard()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is not null
     and (new.role is distinct from old.role
          or new.is_active is distinct from old.is_active) then
    if not public.is_admin() then
      raise exception 'Only an admin can change roles or activation'
        using errcode = 'insufficient_privilege';
    end if;
    if old.id = auth.uid() then
      raise exception 'You cannot change your own role or activation'
        using errcode = 'insufficient_privilege';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists profile_guard on public.profiles;
create trigger profile_guard before update on public.profiles
  for each row execute function public.tg_profile_guard();

-- ------------------------------------------------------ review approval
create or replace function public.tg_review_approval()
returns trigger language plpgsql set search_path = public
as $$
begin
  if new.status = 'approved' then
    new.approved_at := coalesce(new.approved_at, now());
    new.approved_by := coalesce(new.approved_by, auth.uid());
  else
    new.approved_at := null;
    new.approved_by := null;
  end if;
  return new;
end $$;

drop trigger if exists review_approval on public.reviews;
create trigger review_approval before insert or update on public.reviews
  for each row execute function public.tg_review_approval();

-- ------------------------------------------------- new auth user profile
-- Sign-ups get an inactive technician profile; an admin activates them.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  insert into public.profiles (id, full_name, phone, role, is_active)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    new.raw_user_meta_data ->> 'phone',
    'technician',
    false
  )
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
