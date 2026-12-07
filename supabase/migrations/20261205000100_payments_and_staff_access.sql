-- Phase 3, payments and staff access (patch 0009): the manual bank-transfer journey after a request is created.
-- Customer: "I have paid" (sender name, amount, time). Staff (admin or operator, two-step verified): record the bank credit,
-- confirm a payment against that credit, reopen an expired payment with a reason, and read the queue and the reconciliation.
-- Specification Section 10. Every money change is a function that checks the caller, locks the row, writes the event and the
-- audit row in the same transaction. Staff functions identify the caller from the sign-in token (staff_id() needs aal2), so the
-- database, not only the screens, requires two-step verification. Safe to run twice. Wrapped in a transaction.
begin;

-- What the customer says they paid, kept apart from what the bank shows (amount_received_minor).
alter table public.payments add column if not exists amount_claimed_minor bigint check (amount_claimed_minor > 0);

-- A bank reference entered twice is the same credit entered twice.
create unique index if not exists bank_credits_bank_reference_idx on public.bank_credits (bank_reference) where bank_reference is not null;

-- ---------------------------------------------------------------------------
-- Customer: "I have paid". Called by the server layer with the customer id it read from the verified session.
-- ---------------------------------------------------------------------------
create or replace function public.claim_payment(
  p_customer_id       uuid,
  p_payment_reference text,
  p_sender_name       text,
  p_amount_minor      bigint,
  p_transferred_at    timestamptz
)
returns table (out_status text, out_payment_reference text, out_ticket_reference text)
language plpgsql security definer set search_path = '' as $$
declare
  v_name text := btrim(coalesce(p_sender_name, ''));
  v_pay record;
begin
  if p_customer_id is null then raise exception 'claim_payment: customer_not_found'; end if;
  if length(v_name) not between 2 and 120 then raise exception 'claim_payment: invalid_sender_name'; end if;
  if p_amount_minor is null or p_amount_minor < 1 or p_amount_minor > 999999999999 then raise exception 'claim_payment: invalid_amount'; end if;
  if p_transferred_at is null or p_transferred_at > now() + interval '10 minutes' or p_transferred_at < now() - interval '30 days' then
    raise exception 'claim_payment: invalid_time';
  end if;

  -- The payment must belong to this customer's ticket. A wrong or foreign reference looks the same as a missing one.
  select p.id, p.status, p.currency, t.id as ticket_id, t.reference as ticket_reference, p.reference as payment_reference
    into v_pay
    from public.payments p join public.tickets t on t.id = p.ticket_id
   where p.reference = p_payment_reference and t.customer_id = p_customer_id and t.purged_at is null
     for update of p;
  if not found then raise exception 'claim_payment: payment_not_found'; end if;

  -- A late claim is allowed on a still-pending payment, because customers do pay late (Section 10); the operator decides.
  -- A claim can be corrected until an operator has looked at it.
  if v_pay.status not in ('pending', 'awaiting_confirmation') then raise exception 'claim_payment: not_claimable'; end if;

  update public.payments
     set status = 'awaiting_confirmation', sender_name = v_name, amount_claimed_minor = p_amount_minor, claimed_paid_at = p_transferred_at
   where id = v_pay.id;

  -- The sender name is personal data and is cleared by the purge with the payment row, so it stays out of the event.
  insert into public.ticket_events (ticket_id, event_type, actor_type, actor_id, payload, visible_to_customer)
  values (v_pay.ticket_id, 'payment_claimed', 'customer', p_customer_id,
          jsonb_build_object('payment_reference', v_pay.payment_reference, 'amount_claimed_minor', p_amount_minor, 'currency', v_pay.currency), true);
  perform public.audit('customer', p_customer_id, 'claim payment', 'payments', v_pay.id,
                       jsonb_build_object('amount_claimed_minor', p_amount_minor, 'currency', v_pay.currency));

  return query select 'awaiting_confirmation'::text, v_pay.payment_reference, v_pay.ticket_reference;
end $$;
revoke all on function public.claim_payment(uuid, text, text, bigint, timestamptz) from public, anon, authenticated;
grant execute on function public.claim_payment(uuid, text, text, bigint, timestamptz) to service_role;

-- ---------------------------------------------------------------------------
-- Staff: the caller must be an active admin or operator with two-step verification.
-- ---------------------------------------------------------------------------
create or replace function public.require_cashier()
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare v uuid := public.staff_id();
begin
  if v is null or public.staff_role() not in ('admin', 'operator') then raise exception 'payments: not_allowed'; end if;
  return v;
end $$;
revoke all on function public.require_cashier() from public, anon, authenticated;

-- Record a credit seen on the bank statement. Confirmation matches a payment to one of these.
create or replace function public.record_bank_credit(
  p_credited_at    timestamptz,
  p_amount_minor   bigint,
  p_sender_name    text,
  p_narration      text,
  p_bank_reference text
)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_staff uuid := public.require_cashier();
  v_ref text := nullif(btrim(coalesce(p_bank_reference, '')), '');
  v_sender text := nullif(btrim(coalesce(p_sender_name, '')), '');
  v_narr text := nullif(btrim(coalesce(p_narration, '')), '');
  v_id uuid;
begin
  if p_amount_minor is null or p_amount_minor < 1 or p_amount_minor > 999999999999 then raise exception 'record_bank_credit: invalid_amount'; end if;
  if p_credited_at is null or p_credited_at > now() + interval '1 day' or p_credited_at < now() - interval '400 days' then raise exception 'record_bank_credit: invalid_time'; end if;
  if v_sender is not null and length(v_sender) > 120 then raise exception 'record_bank_credit: invalid_sender_name'; end if;
  if v_narr is not null and length(v_narr) > 300 then raise exception 'record_bank_credit: invalid_narration'; end if;
  if v_ref is not null and length(v_ref) > 80 then raise exception 'record_bank_credit: invalid_bank_reference'; end if;
  if v_ref is not null and exists (select 1 from public.bank_credits c where c.bank_reference = v_ref) then
    raise exception 'record_bank_credit: duplicate_bank_reference';
  end if;

  insert into public.bank_credits (credited_at, amount_minor, currency, narration, sender_name, bank_reference, recorded_by)
  values (p_credited_at, p_amount_minor, 'NGN', v_narr, v_sender, v_ref, v_staff)
  returning id into v_id;
  perform public.audit('staff', v_staff, 'record bank credit', 'bank_credits', v_id, jsonb_build_object('amount_minor', p_amount_minor));
  return v_id;
end $$;
revoke all on function public.record_bank_credit(timestamptz, bigint, text, text, text) from public, anon;
grant execute on function public.record_bank_credit(timestamptz, bigint, text, text, text) to authenticated;

-- Confirm a payment against one real bank credit. One credit can match one payment (a unique key on payments).
create or replace function public.confirm_payment(p_payment_id uuid, p_bank_credit_id uuid)
returns table (out_status text, out_amount_received_minor bigint, out_amount_expected_minor bigint)
language plpgsql security definer set search_path = '' as $$
declare
  v_staff uuid := public.require_cashier();
  v_role text := public.staff_role();
  v_pay record; v_credit record; v_status text;
begin
  select p.id, p.status, p.currency, p.amount_expected_minor, p.created_at, p.reference, t.id as ticket_id, t.status as ticket_status, t.assignee_id
    into v_pay
    from public.payments p join public.tickets t on t.id = p.ticket_id
   where p.id = p_payment_id and t.purged_at is null
     for update of p;
  if not found then raise exception 'confirm_payment: payment_not_found'; end if;
  if v_role = 'operator' and v_pay.assignee_id is not null and v_pay.assignee_id <> v_staff then raise exception 'confirm_payment: not_your_ticket'; end if;
  if v_pay.status not in ('pending', 'awaiting_confirmation') then raise exception 'confirm_payment: not_confirmable'; end if;

  select c.id, c.amount_minor, c.currency, c.credited_at into v_credit from public.bank_credits c where c.id = p_bank_credit_id for update;
  if not found then raise exception 'confirm_payment: credit_not_found'; end if;
  if v_credit.currency <> v_pay.currency then raise exception 'confirm_payment: currency_mismatch'; end if;
  if exists (select 1 from public.payments o where o.bank_credit_id = v_credit.id) then raise exception 'confirm_payment: credit_already_used'; end if;
  -- The payment reference is made when the request is submitted, so money that arrived earlier cannot be for this request.
  if v_credit.credited_at < v_pay.created_at - interval '1 hour' then raise exception 'confirm_payment: credit_before_request'; end if;

  v_status := case when v_credit.amount_minor = v_pay.amount_expected_minor then 'paid'
                   when v_credit.amount_minor < v_pay.amount_expected_minor then 'underpaid'
                   else 'overpaid' end;

  update public.payments
     set status = v_status, amount_received_minor = v_credit.amount_minor, bank_credit_id = v_credit.id,
         confirmed_by = v_staff, confirmed_at = now()
   where id = v_pay.id;

  -- Work begins only after money is confirmed (Section 10). An underpayment leaves the ticket waiting for payment.
  if v_status in ('paid', 'overpaid') and v_pay.ticket_status = 'awaiting_payment' then
    update public.tickets set status = 'in_progress', current_stage = 'paid', assignee_id = coalesce(assignee_id, v_staff) where id = v_pay.ticket_id;
  end if;

  insert into public.ticket_events (ticket_id, event_type, actor_type, actor_id, payload, visible_to_customer)
  values (v_pay.ticket_id, case when v_status = 'underpaid' then 'payment_underpaid' else 'payment_confirmed' end, 'staff', v_staff,
          jsonb_build_object('payment_reference', v_pay.reference, 'status', v_status, 'amount_received_minor', v_credit.amount_minor,
                             'amount_expected_minor', v_pay.amount_expected_minor, 'currency', v_pay.currency), true);
  perform public.audit('staff', v_staff, 'confirm payment', 'payments', v_pay.id,
                       jsonb_build_object('status', v_status, 'bank_credit_id', v_credit.id, 'amount_received_minor', v_credit.amount_minor,
                                          'amount_expected_minor', v_pay.amount_expected_minor));
  return query select v_status, v_credit.amount_minor, v_pay.amount_expected_minor;
end $$;
revoke all on function public.confirm_payment(uuid, uuid) from public, anon;
grant execute on function public.confirm_payment(uuid, uuid) to authenticated;

-- Reopen an expired payment with a reason (Section 10). The reason goes to the audit log, not to the customer's timeline.
create or replace function public.reopen_payment(p_payment_id uuid, p_reason text)
returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  v_staff uuid := public.require_cashier();
  v_role text := public.staff_role();
  v_reason text := btrim(coalesce(p_reason, ''));
  v_pay record; v_hours int; v_exp timestamptz;
begin
  if length(v_reason) not between 5 and 300 then raise exception 'reopen_payment: invalid_reason'; end if;
  select p.id, p.status, p.reference, t.id as ticket_id, t.status as ticket_status, t.assignee_id
    into v_pay
    from public.payments p join public.tickets t on t.id = p.ticket_id
   where p.id = p_payment_id and t.purged_at is null
     for update of p;
  if not found then raise exception 'reopen_payment: payment_not_found'; end if;
  if v_role = 'operator' and v_pay.assignee_id is not null and v_pay.assignee_id <> v_staff then raise exception 'reopen_payment: not_your_ticket'; end if;
  if v_pay.status <> 'expired' then raise exception 'reopen_payment: not_expired'; end if;

  v_hours := coalesce((select (s.value #>> '{}')::int from public.app_settings s where s.key = 'unpaid_expiry_hours'), 72);
  v_exp := now() + make_interval(hours => v_hours);
  update public.payments set status = 'pending', expires_at = v_exp, reopened_by = v_staff, reopen_reason = v_reason where id = v_pay.id;
  if v_pay.ticket_status = 'expired' then
    update public.tickets set status = 'awaiting_payment', current_stage = 'payment', close_reason = null, purge_due_at = null where id = v_pay.ticket_id;
  end if;

  insert into public.ticket_events (ticket_id, event_type, actor_type, actor_id, payload, visible_to_customer)
  values (v_pay.ticket_id, 'payment_reopened', 'staff', v_staff, jsonb_build_object('payment_reference', v_pay.reference, 'expires_at', v_exp), true);
  perform public.audit('staff', v_staff, 'reopen payment', 'payments', v_pay.id, jsonb_build_object('reason', v_reason, 'expires_at', v_exp));
  return v_exp;
end $$;
revoke all on function public.reopen_payment(uuid, text) from public, anon;
grant execute on function public.reopen_payment(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Staff reads. Row-level security would hide unassigned tickets' payments from operators, which is wrong for a queue
-- that exists to be picked up, so these read functions check the role themselves and return only money fields.
-- ---------------------------------------------------------------------------
create or replace function public.staff_payment_queue()
returns table (payment_id uuid, payment_reference text, ticket_reference text, is_test boolean, status text, currency text,
               amount_expected_minor bigint, amount_claimed_minor bigint, sender_name text, claimed_paid_at timestamptz,
               created_at timestamptz, expires_at timestamptz, assignee_id uuid)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_cashier();
  return query
    select p.id, p.reference, t.reference, t.is_test, p.status, p.currency, p.amount_expected_minor, p.amount_claimed_minor,
           p.sender_name, p.claimed_paid_at, p.created_at, p.expires_at, t.assignee_id
      from public.payments p join public.tickets t on t.id = p.ticket_id
     where p.status in ('pending', 'awaiting_confirmation', 'underpaid', 'expired') and t.purged_at is null
     order by (p.status = 'awaiting_confirmation') desc, coalesce(p.claimed_paid_at, p.created_at) asc
     limit 200;
end $$;
revoke all on function public.staff_payment_queue() from public, anon;
grant execute on function public.staff_payment_queue() to authenticated;

create or replace function public.staff_unmatched_credits()
returns table (credit_id uuid, credited_at timestamptz, amount_minor bigint, currency text, sender_name text, narration text, bank_reference text)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_cashier();
  return query
    select c.id, c.credited_at, c.amount_minor, c.currency, c.sender_name, c.narration, c.bank_reference
      from public.bank_credits c
     where not exists (select 1 from public.payments p where p.bank_credit_id = c.id)
     order by c.credited_at desc
     limit 200;
end $$;
revoke all on function public.staff_unmatched_credits() from public, anon;
grant execute on function public.staff_unmatched_credits() to authenticated;

-- The reconciliation for a range of days (Lagos time): confirmed payments with the credit that backs them, every open payment,
-- and credits that match nothing. The screen compares these with the bank statement (Section 10).
create or replace function public.staff_reconciliation(p_from date, p_to date)
returns table (kind text, payment_reference text, ticket_reference text, is_test boolean, status text, currency text,
               amount_expected_minor bigint, amount_received_minor bigint, sender_name text, claimed_paid_at timestamptz,
               confirmed_at timestamptz, confirmed_by_name text, credit_id uuid, credited_at timestamptz,
               credit_amount_minor bigint, credit_sender_name text, credit_narration text, bank_reference text)
language plpgsql stable security definer set search_path = '' as $$
declare v_start timestamptz; v_end timestamptz;
begin
  perform public.require_cashier();
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 92 then raise exception 'reconciliation: invalid_range'; end if;
  v_start := p_from::timestamp at time zone 'Africa/Lagos';
  v_end := (p_to + 1)::timestamp at time zone 'Africa/Lagos';
  return query
    select 'confirmed'::text, p.reference, t.reference, t.is_test, p.status, p.currency, p.amount_expected_minor, p.amount_received_minor,
           p.sender_name, p.claimed_paid_at, p.confirmed_at, coalesce(s.full_name, s.email), c.id, c.credited_at, c.amount_minor,
           c.sender_name, c.narration, c.bank_reference
      from public.payments p
      join public.tickets t on t.id = p.ticket_id
      left join public.staff_users s on s.id = p.confirmed_by
      left join public.bank_credits c on c.id = p.bank_credit_id
     where p.status in ('paid', 'underpaid', 'overpaid', 'refunded', 'partially_refunded') and p.confirmed_at >= v_start and p.confirmed_at < v_end
    union all
    select 'open'::text, p.reference, t.reference, t.is_test, p.status, p.currency, p.amount_expected_minor, null::bigint,
           p.sender_name, p.claimed_paid_at, null::timestamptz, null::text, null::uuid, null::timestamptz, null::bigint, null::text, null::text, null::text
      from public.payments p join public.tickets t on t.id = p.ticket_id
     where p.status in ('pending', 'awaiting_confirmation') and t.purged_at is null
    union all
    select 'unmatched_credit'::text, null::text, null::text, null::boolean, null::text, c.currency, null::bigint, null::bigint,
           null::text, null::timestamptz, null::timestamptz, null::text, c.id, c.credited_at, c.amount_minor, c.sender_name, c.narration, c.bank_reference
      from public.bank_credits c
     where c.credited_at >= v_start and c.credited_at < v_end
       and not exists (select 1 from public.payments p where p.bank_credit_id = c.id);
end $$;
revoke all on function public.staff_reconciliation(date, date) from public, anon;
grant execute on function public.staff_reconciliation(date, date) to authenticated;

insert into public.applied_migrations (filename) values ('20261205000100_payments_and_staff_access.sql')
on conflict (filename) do nothing;

commit;
