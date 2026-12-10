-- Phase 3, underpayment settlement (patch 0011): what happens after a payment is recorded as underpaid.
-- The customer has two choices, each shown on their request page: pay the difference (a top-up, matched to its own real
-- bank credit) or ask for a refund of what was received (the account to refund to is encrypted by the server layer, read
-- only by an admin with a logged reason, and wiped when the refund is paid, withdrawn or the request is purged).
-- An underpayment carries a settle-by date (setting underpaid_settle_days, default 3). The scheduled jobs of patch 0012
-- act on it; this patch only records it. Money leaving the business is recorded by an admin only.
-- Every change is a function that checks the caller, locks the rows and writes the event and the audit row in the same
-- transaction. Safe to run twice. Wrapped in a transaction.
begin;

-- ---------------------------------------------------------------------------
-- Settings, columns, constraints
-- ---------------------------------------------------------------------------
insert into public.app_settings (key, value, description) values
  ('underpaid_settle_days', '3', 'Days a customer has to top up an underpayment or ask for a refund (1 to 7).'),
  ('refund_purge_hours', '24', 'Hours after a refund is paid before the request''s personal data is purged.')
on conflict (key) do nothing;

alter table public.payments add column if not exists settle_by timestamptz;
alter table public.payments add column if not exists topup_claimed_at timestamptz;

alter table public.refunds add column if not exists requested_by_customer uuid references public.customers (id) on delete set null;
alter table public.refunds add column if not exists details_ciphertext bytea;   -- account name, number and bank, sealed by the server layer
alter table public.refunds add column if not exists details_key_id text;
alter table public.refunds add column if not exists withdrawn_at timestamptz;

alter table public.refunds drop constraint if exists refunds_status_check;
alter table public.refunds add constraint refunds_status_check check (status in ('requested', 'approved', 'paid', 'rejected', 'withdrawn'));
-- Sealed details exist only while a refund is waiting to be paid.
alter table public.refunds drop constraint if exists refunds_details_only_while_open;
alter table public.refunds add constraint refunds_details_only_while_open check (
  (details_ciphertext is null and details_key_id is null)
  or (details_ciphertext is not null and details_key_id is not null and status in ('requested', 'approved')));
-- One open refund per payment.
create unique index if not exists refunds_one_open_per_payment on public.refunds (payment_id) where status in ('requested', 'approved');

-- The sealed details are never readable through the table, whatever the role. Only the logged function below returns them.
revoke select on public.refunds from authenticated;
grant select (id, payment_id, amount_minor, reason, status, requested_by, requested_by_customer, approved_by, bank_reference,
              created_at, paid_at, withdrawn_at) on public.refunds to authenticated;

-- ---------------------------------------------------------------------------
-- Top-ups: each one is backed by its own bank credit. A credit can back one payment or one top-up, never two things.
-- ---------------------------------------------------------------------------
create table if not exists public.payment_topups (
  id             uuid primary key default gen_random_uuid(),
  payment_id     uuid not null references public.payments (id),
  bank_credit_id uuid not null unique references public.bank_credits (id),
  amount_minor   bigint not null check (amount_minor > 0),
  confirmed_by   uuid references public.staff_users (id),
  confirmed_at   timestamptz not null default now()
);
create index if not exists payment_topups_payment_idx on public.payment_topups (payment_id);
alter table public.payment_topups enable row level security;
revoke all on public.payment_topups from public, anon, authenticated;
drop trigger if exists payment_topups_append_only on public.payment_topups;
create trigger payment_topups_append_only before update or delete on public.payment_topups
  for each row execute function public.forbid_change_strict();

create or replace function public.credit_single_use()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_table_name = 'payments' then
    if new.bank_credit_id is not null and exists (select 1 from public.payment_topups x where x.bank_credit_id = new.bank_credit_id) then
      raise exception 'credit_single_use: a bank credit can back only one payment or top-up';
    end if;
  else
    if exists (select 1 from public.payments p where p.bank_credit_id = new.bank_credit_id) then
      raise exception 'credit_single_use: a bank credit can back only one payment or top-up';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists payments_credit_single_use on public.payments;
create trigger payments_credit_single_use before insert or update of bank_credit_id on public.payments
  for each row execute function public.credit_single_use();
drop trigger if exists payment_topups_credit_single_use on public.payment_topups;
create trigger payment_topups_credit_single_use before insert on public.payment_topups
  for each row execute function public.credit_single_use();

-- ---------------------------------------------------------------------------
-- Money in, admin only: who may record a refund as paid.
-- ---------------------------------------------------------------------------
create or replace function public.require_finance_admin()
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare v uuid := public.staff_id();
begin
  if v is null or public.staff_role() <> 'admin' then raise exception 'refunds: not_allowed'; end if;
  return v;
end $$;
revoke all on function public.require_finance_admin() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Customer: "I have paid". Now also accepted on an underpaid payment, where it is a claim that the difference was sent.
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
  -- A claim can be corrected until an operator has looked at it. On an underpayment the claim is for the difference.
  if v_pay.status not in ('pending', 'awaiting_confirmation', 'underpaid') then raise exception 'claim_payment: not_claimable'; end if;

  if v_pay.status = 'underpaid' then
    -- A customer who has asked for a refund must withdraw that first, so the same money is never settled two ways.
    if exists (select 1 from public.refunds r where r.payment_id = v_pay.id and r.status in ('requested', 'approved')) then
      raise exception 'claim_payment: refund_pending';
    end if;
    update public.payments
       set sender_name = v_name, amount_claimed_minor = p_amount_minor, claimed_paid_at = p_transferred_at, topup_claimed_at = now()
     where id = v_pay.id;
    insert into public.ticket_events (ticket_id, event_type, actor_type, actor_id, payload, visible_to_customer)
    values (v_pay.ticket_id, 'topup_claimed', 'customer', p_customer_id,
            jsonb_build_object('payment_reference', v_pay.payment_reference, 'amount_claimed_minor', p_amount_minor, 'currency', v_pay.currency), true);
    perform public.audit('customer', p_customer_id, 'claim top-up', 'payments', v_pay.id,
                         jsonb_build_object('amount_claimed_minor', p_amount_minor, 'currency', v_pay.currency));
    return query select 'underpaid'::text, v_pay.payment_reference, v_pay.ticket_reference;
    return;
  end if;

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
-- Changed functions: each is the earlier definition with the changes named in its comments.
-- ---------------------------------------------------------------------------
-- Confirm a payment against one real bank credit. One credit can match one payment (a unique key on payments).
create or replace function public.confirm_payment(p_payment_id uuid, p_bank_credit_id uuid)
returns table (out_status text, out_amount_received_minor bigint, out_amount_expected_minor bigint)
language plpgsql security definer set search_path = '' as $$
declare
  v_staff uuid := public.require_cashier();
  v_role text := public.staff_role();
  v_pay record; v_credit record; v_status text; v_days int;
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
  if exists (select 1 from public.payments o where o.bank_credit_id = v_credit.id)
     or exists (select 1 from public.payment_topups x where x.bank_credit_id = v_credit.id) then
    raise exception 'confirm_payment: credit_already_used';
  end if;
  -- The payment reference is made when the request is submitted, so money that arrived earlier cannot be for this request.
  if v_credit.credited_at < v_pay.created_at - interval '1 hour' then raise exception 'confirm_payment: credit_before_request'; end if;

  v_status := case when v_credit.amount_minor = v_pay.amount_expected_minor then 'paid'
                   when v_credit.amount_minor < v_pay.amount_expected_minor then 'underpaid'
                   else 'overpaid' end;

  -- An underpayment starts the settle-by clock: the customer tops up or asks for a refund before it ends.
  v_days := least(greatest(coalesce((select (s.value #>> '{}')::int from public.app_settings s where s.key = 'underpaid_settle_days'), 3), 1), 7);
  update public.payments
     set status = v_status, amount_received_minor = v_credit.amount_minor, bank_credit_id = v_credit.id,
         confirmed_by = v_staff, confirmed_at = now(), topup_claimed_at = null,
         settle_by = case when v_status = 'underpaid' then now() + make_interval(days => v_days) else null end
   where id = v_pay.id;

  -- Work begins only after money is confirmed (Section 10). An underpayment leaves the ticket waiting for payment.
  if v_status in ('paid', 'overpaid') and v_pay.ticket_status = 'awaiting_payment' then
    update public.tickets set status = 'in_progress', current_stage = 'paid', assignee_id = coalesce(assignee_id, v_staff) where id = v_pay.ticket_id;
  end if;

  insert into public.ticket_events (ticket_id, event_type, actor_type, actor_id, payload, visible_to_customer)
  values (v_pay.ticket_id, case when v_status = 'underpaid' then 'payment_underpaid' else 'payment_confirmed' end, 'staff', v_staff,
          jsonb_build_object('payment_reference', v_pay.reference, 'status', v_status, 'amount_received_minor', v_credit.amount_minor,
                             'amount_expected_minor', v_pay.amount_expected_minor, 'currency', v_pay.currency,
                             'shortfall_minor', greatest(v_pay.amount_expected_minor - v_credit.amount_minor, 0)), true);
  perform public.audit('staff', v_staff, 'confirm payment', 'payments', v_pay.id,
                       jsonb_build_object('status', v_status, 'bank_credit_id', v_credit.id, 'amount_received_minor', v_credit.amount_minor,
                                          'amount_expected_minor', v_pay.amount_expected_minor));
  return query select v_status, v_credit.amount_minor, v_pay.amount_expected_minor;
end $$;
revoke all on function public.confirm_payment(uuid, uuid) from public, anon;
grant execute on function public.confirm_payment(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Staff: confirm a top-up against its own real bank credit. The credit adds to what was received. When the total reaches
-- the amount due the payment becomes paid (or overpaid) and work begins; a part top-up leaves it underpaid.
-- ---------------------------------------------------------------------------
create or replace function public.confirm_topup(p_payment_id uuid, p_bank_credit_id uuid)
returns table (out_status text, out_amount_received_minor bigint, out_amount_expected_minor bigint)
language plpgsql security definer set search_path = '' as $$
declare
  v_staff uuid := public.require_cashier();
  v_role text := public.staff_role();
  v_pay record; v_credit record; v_total bigint; v_status text;
begin
  select p.id, p.status, p.currency, p.amount_expected_minor, p.amount_received_minor, p.created_at, p.reference,
         t.id as ticket_id, t.status as ticket_status, t.assignee_id
    into v_pay
    from public.payments p join public.tickets t on t.id = p.ticket_id
   where p.id = p_payment_id and t.purged_at is null
     for update of p;
  if not found then raise exception 'confirm_topup: payment_not_found'; end if;
  if v_role = 'operator' and v_pay.assignee_id is not null and v_pay.assignee_id <> v_staff then raise exception 'confirm_topup: not_your_ticket'; end if;
  if v_pay.status <> 'underpaid' then raise exception 'confirm_topup: not_underpaid'; end if;
  if exists (select 1 from public.refunds r where r.payment_id = v_pay.id and r.status in ('requested', 'approved')) then
    raise exception 'confirm_topup: refund_pending';
  end if;

  select c.id, c.amount_minor, c.currency, c.credited_at into v_credit from public.bank_credits c where c.id = p_bank_credit_id for update;
  if not found then raise exception 'confirm_topup: credit_not_found'; end if;
  if v_credit.currency <> v_pay.currency then raise exception 'confirm_topup: currency_mismatch'; end if;
  if exists (select 1 from public.payments o where o.bank_credit_id = v_credit.id)
     or exists (select 1 from public.payment_topups x where x.bank_credit_id = v_credit.id) then
    raise exception 'confirm_topup: credit_already_used';
  end if;
  if v_credit.credited_at < v_pay.created_at - interval '1 hour' then raise exception 'confirm_topup: credit_before_request'; end if;

  v_total := coalesce(v_pay.amount_received_minor, 0) + v_credit.amount_minor;
  v_status := case when v_total = v_pay.amount_expected_minor then 'paid'
                   when v_total < v_pay.amount_expected_minor then 'underpaid'
                   else 'overpaid' end;

  insert into public.payment_topups (payment_id, bank_credit_id, amount_minor, confirmed_by)
  values (v_pay.id, v_credit.id, v_credit.amount_minor, v_staff);

  if v_status = 'underpaid' then
    update public.payments set amount_received_minor = v_total, topup_claimed_at = null where id = v_pay.id;
  else
    -- The payment is complete now, so this is when it counts as confirmed: the turnaround starts here.
    update public.payments
       set status = v_status, amount_received_minor = v_total, topup_claimed_at = null, settle_by = null,
           confirmed_by = v_staff, confirmed_at = now()
     where id = v_pay.id;
    if v_pay.ticket_status = 'awaiting_payment' then
      update public.tickets set status = 'in_progress', current_stage = 'paid', assignee_id = coalesce(assignee_id, v_staff) where id = v_pay.ticket_id;
    end if;
  end if;

  insert into public.ticket_events (ticket_id, event_type, actor_type, actor_id, payload, visible_to_customer)
  values (v_pay.ticket_id, case when v_status = 'underpaid' then 'payment_topup_received' else 'payment_confirmed' end, 'staff', v_staff,
          jsonb_build_object('payment_reference', v_pay.reference, 'status', v_status, 'topup_minor', v_credit.amount_minor,
                             'amount_received_minor', v_total, 'amount_expected_minor', v_pay.amount_expected_minor,
                             'shortfall_minor', greatest(v_pay.amount_expected_minor - v_total, 0), 'currency', v_pay.currency), true);
  perform public.audit('staff', v_staff, 'confirm top-up', 'payments', v_pay.id,
                       jsonb_build_object('status', v_status, 'bank_credit_id', v_credit.id, 'topup_minor', v_credit.amount_minor,
                                          'amount_received_minor', v_total, 'amount_expected_minor', v_pay.amount_expected_minor));
  return query select v_status, v_total, v_pay.amount_expected_minor;
end $$;
revoke all on function public.confirm_topup(uuid, uuid) from public, anon;
grant execute on function public.confirm_topup(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Customer: ask for a refund of what was received. The server layer seals the account details (name, number, bank) before
-- calling, bound to the ticket, so the database only ever holds ciphertext. Called with the customer id the server read
-- from the verified session.
-- ---------------------------------------------------------------------------
create or replace function public.request_refund(p_customer_id uuid, p_ticket_reference text, p_ciphertext bytea, p_key_id text)
returns table (out_refund_status text, out_amount_minor bigint)
language plpgsql security definer set search_path = '' as $$
declare v_pay record; v_refund uuid;
begin
  if p_customer_id is null then raise exception 'refund_request: customer_not_found'; end if;
  if p_ciphertext is null or length(p_ciphertext) < 29 or length(p_ciphertext) > 4096 then raise exception 'refund_request: invalid_details'; end if;
  if p_key_id is null or p_key_id !~ '^[A-Za-z0-9_-]{1,32}$' then raise exception 'refund_request: invalid_details'; end if;

  select p.id, p.status, p.currency, p.amount_received_minor, p.reference, t.id as ticket_id
    into v_pay
    from public.tickets t join public.payments p on p.ticket_id = t.id
   where t.reference = p_ticket_reference and t.customer_id = p_customer_id and t.purged_at is null
   order by (p.status = 'underpaid') desc
   limit 1
     for update of p;
  if not found then raise exception 'refund_request: ticket_not_found'; end if;
  if v_pay.status <> 'underpaid' or coalesce(v_pay.amount_received_minor, 0) < 1 then raise exception 'refund_request: not_underpaid'; end if;
  if exists (select 1 from public.refunds r where r.payment_id = v_pay.id and r.status in ('requested', 'approved')) then
    raise exception 'refund_request: already_requested';
  end if;

  insert into public.refunds (payment_id, amount_minor, reason, status, requested_by_customer, details_ciphertext, details_key_id)
  values (v_pay.id, v_pay.amount_received_minor, 'Customer chose a refund of an underpayment.', 'requested', p_customer_id, p_ciphertext, p_key_id)
  returning id into v_refund;

  insert into public.ticket_events (ticket_id, event_type, actor_type, actor_id, payload, visible_to_customer)
  values (v_pay.ticket_id, 'refund_requested', 'customer', p_customer_id,
          jsonb_build_object('payment_reference', v_pay.reference, 'amount_minor', v_pay.amount_received_minor, 'currency', v_pay.currency), true);
  -- The refund account is never written to the audit log or an event.
  perform public.audit('customer', p_customer_id, 'request refund', 'refunds', v_refund,
                       jsonb_build_object('amount_minor', v_pay.amount_received_minor, 'currency', v_pay.currency));
  return query select 'requested'::text, v_pay.amount_received_minor;
end $$;
revoke all on function public.request_refund(uuid, text, bytea, text) from public, anon, authenticated;
grant execute on function public.request_refund(uuid, text, bytea, text) to service_role;

-- Customer: change their mind before the refund is paid. The sealed details are wiped, and top-up is possible again.
create or replace function public.withdraw_refund_request(p_customer_id uuid, p_ticket_reference text)
returns text
language plpgsql security definer set search_path = '' as $$
declare v_ref record;
begin
  if p_customer_id is null then raise exception 'refund_request: customer_not_found'; end if;
  select r.id, r.status, p.reference as payment_reference, t.id as ticket_id
    into v_ref
    from public.tickets t join public.payments p on p.ticket_id = t.id join public.refunds r on r.payment_id = p.id
   where t.reference = p_ticket_reference and t.customer_id = p_customer_id and t.purged_at is null and r.status = 'requested'
     for update of r;
  if not found then raise exception 'refund_request: no_open_request'; end if;

  update public.refunds set status = 'withdrawn', withdrawn_at = now(), details_ciphertext = null, details_key_id = null where id = v_ref.id;
  insert into public.ticket_events (ticket_id, event_type, actor_type, actor_id, payload, visible_to_customer)
  values (v_ref.ticket_id, 'refund_withdrawn', 'customer', p_customer_id, jsonb_build_object('payment_reference', v_ref.payment_reference), true);
  perform public.audit('customer', p_customer_id, 'withdraw refund request', 'refunds', v_ref.id, '{}'::jsonb);
  return 'withdrawn';
end $$;
revoke all on function public.withdraw_refund_request(uuid, text) from public, anon, authenticated;
grant execute on function public.withdraw_refund_request(uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- Admin: the refund queue holds no account details, only that a refund is waiting and for how much.
-- ---------------------------------------------------------------------------
create or replace function public.staff_refund_queue()
returns table (refund_id uuid, ticket_reference text, payment_reference text, is_test boolean, status text, currency text,
               amount_minor bigint, requested_at timestamptz, has_details boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_finance_admin();
  return query
    select r.id, t.reference, p.reference, t.is_test, r.status, p.currency, r.amount_minor, r.created_at, (r.details_ciphertext is not null)
      from public.refunds r join public.payments p on p.id = r.payment_id join public.tickets t on t.id = p.ticket_id
     where r.status in ('requested', 'approved') and t.purged_at is null
     order by r.created_at asc
     limit 200;
end $$;
revoke all on function public.staff_refund_queue() from public, anon;
grant execute on function public.staff_refund_queue() to authenticated;

-- The access check for showing the account to pay: admin only, the refund still waiting, its ticket not purged. The server
-- layer then reads the sealed details with the service role through read_refund_details, which writes the audit row.
create or replace function public.refund_for_payout(p_refund_id uuid)
returns table (out_ticket_id uuid, out_ticket_reference text, out_amount_minor bigint, out_currency text, out_has_details boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_finance_admin();
  return query
    select t.id, t.reference, r.amount_minor, p.currency, (r.details_ciphertext is not null)
      from public.refunds r join public.payments p on p.id = r.payment_id join public.tickets t on t.id = p.ticket_id
     where r.id = p_refund_id and r.status in ('requested', 'approved') and t.purged_at is null;
  if not found then raise exception 'refunds: refund_not_found'; end if;
end $$;
revoke all on function public.refund_for_payout(uuid) from public, anon;
grant execute on function public.refund_for_payout(uuid) to authenticated;

create or replace function public.read_refund_details(p_refund_id uuid, p_actor_staff_id uuid, p_reason text)
returns table (out_ticket_id uuid, out_ciphertext bytea, out_key_id text)
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(btrim(p_reason), '') = '' then raise exception 'a reason is required to read refund details'; end if;
  perform public.audit('staff', p_actor_staff_id, 'refund_details_read', 'refunds', p_refund_id, jsonb_build_object('reason', p_reason));
  return query
    select t.id, r.details_ciphertext, r.details_key_id
      from public.refunds r join public.payments p on p.id = r.payment_id join public.tickets t on t.id = p.ticket_id
     where r.id = p_refund_id and r.status in ('requested', 'approved') and r.details_ciphertext is not null and t.purged_at is null;
end $$;
revoke all on function public.read_refund_details(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.read_refund_details(uuid, uuid, text) to service_role;

-- Admin: the refund was sent from the bank. The payment becomes refunded, the sealed details are wiped, and the request
-- closes with a purge date a short time ahead (setting refund_purge_hours).
create or replace function public.record_refund_paid(p_refund_id uuid, p_bank_reference text)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_staff uuid := public.require_finance_admin();
  v_ref text := btrim(coalesce(p_bank_reference, ''));
  v_r record; v_hours int;
begin
  if length(v_ref) not between 3 and 80 then raise exception 'refunds: invalid_bank_reference'; end if;
  select r.id, r.status, r.amount_minor, p.id as payment_id, p.reference as payment_reference, p.currency,
         t.id as ticket_id, t.purged_at
    into v_r
    from public.refunds r join public.payments p on p.id = r.payment_id join public.tickets t on t.id = p.ticket_id
   where r.id = p_refund_id
     for update of r, p, t;
  if not found then raise exception 'refunds: refund_not_found'; end if;
  if v_r.purged_at is not null then raise exception 'refunds: refund_not_found'; end if;
  if v_r.status not in ('requested', 'approved') then raise exception 'refunds: not_open'; end if;

  v_hours := coalesce((select (s.value #>> '{}')::int from public.app_settings s where s.key = 'refund_purge_hours'), 24);

  update public.refunds
     set status = 'paid', approved_by = v_staff, paid_at = now(), bank_reference = v_ref, details_ciphertext = null, details_key_id = null
   where id = v_r.id;
  update public.payments set status = 'refunded' where id = v_r.payment_id;
  update public.tickets
     set status = 'closed', close_reason = 'cancelled', purge_due_at = now() + make_interval(hours => v_hours)
   where id = v_r.ticket_id;

  insert into public.ticket_events (ticket_id, event_type, actor_type, actor_id, payload, visible_to_customer)
  values (v_r.ticket_id, 'refund_paid', 'staff', v_staff,
          jsonb_build_object('payment_reference', v_r.payment_reference, 'amount_minor', v_r.amount_minor, 'currency', v_r.currency), true);
  perform public.audit('staff', v_staff, 'record refund paid', 'refunds', v_r.id,
                       jsonb_build_object('amount_minor', v_r.amount_minor, 'currency', v_r.currency, 'bank_reference', v_ref));
  return 'paid';
end $$;
revoke all on function public.record_refund_paid(uuid, text) from public, anon;
grant execute on function public.record_refund_paid(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- The staff payment queue now carries the amount received, the settle-by date, a top-up claim and the refund state.
-- Its return type changes, so it is dropped and made again.
-- ---------------------------------------------------------------------------
drop function if exists public.staff_payment_queue();
create function public.staff_payment_queue()
returns table (payment_id uuid, payment_reference text, ticket_reference text, is_test boolean, status text, currency text,
               amount_expected_minor bigint, amount_claimed_minor bigint, sender_name text, claimed_paid_at timestamptz,
               created_at timestamptz, expires_at timestamptz, assignee_id uuid,
               amount_received_minor bigint, settle_by timestamptz, topup_claimed_at timestamptz, refund_status text, settle_passed boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_cashier();
  return query
    select p.id, p.reference, t.reference, t.is_test, p.status, p.currency, p.amount_expected_minor, p.amount_claimed_minor,
           p.sender_name, p.claimed_paid_at, p.created_at, p.expires_at, t.assignee_id,
           p.amount_received_minor, p.settle_by, p.topup_claimed_at,
           (select r.status from public.refunds r where r.payment_id = p.id and r.status in ('requested', 'approved') limit 1),
           (p.settle_by is not null and p.settle_by < now())
      from public.payments p join public.tickets t on t.id = p.ticket_id
     where p.status in ('pending', 'awaiting_confirmation', 'underpaid', 'expired') and t.purged_at is null
     order by (p.status = 'awaiting_confirmation') desc, (p.topup_claimed_at is not null) desc, coalesce(p.claimed_paid_at, p.created_at) asc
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
       and not exists (select 1 from public.payment_topups x where x.bank_credit_id = c.id)
     order by c.credited_at desc
     limit 200;
end $$;
revoke all on function public.staff_unmatched_credits() from public, anon;
grant execute on function public.staff_unmatched_credits() to authenticated;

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
    select 'topup'::text, p.reference, t.reference, t.is_test, p.status, p.currency, p.amount_expected_minor, x.amount_minor,
           null::text, null::timestamptz, x.confirmed_at, coalesce(s.full_name, s.email), c.id, c.credited_at, c.amount_minor,
           c.sender_name, c.narration, c.bank_reference
      from public.payment_topups x
      join public.payments p on p.id = x.payment_id
      join public.tickets t on t.id = p.ticket_id
      join public.bank_credits c on c.id = x.bank_credit_id
      left join public.staff_users s on s.id = x.confirmed_by
     where x.confirmed_at >= v_start and x.confirmed_at < v_end
    union all
    select 'refund'::text, p.reference, t.reference, t.is_test, r.status, p.currency, p.amount_expected_minor, r.amount_minor,
           null::text, null::timestamptz, r.paid_at, coalesce(a.full_name, a.email), null::uuid, null::timestamptz, null::bigint,
           null::text, null::text, r.bank_reference
      from public.refunds r
      join public.payments p on p.id = r.payment_id
      join public.tickets t on t.id = p.ticket_id
      left join public.staff_users a on a.id = r.approved_by
     where r.status = 'paid' and r.paid_at >= v_start and r.paid_at < v_end
    union all
    select 'unmatched_credit'::text, null::text, null::text, null::boolean, null::text, c.currency, null::bigint, null::bigint,
           null::text, null::timestamptz, null::timestamptz, null::text, c.id, c.credited_at, c.amount_minor, c.sender_name, c.narration, c.bank_reference
      from public.bank_credits c
     where c.credited_at >= v_start and c.credited_at < v_end
       and not exists (select 1 from public.payments p where p.bank_credit_id = c.id)
       and not exists (select 1 from public.payment_topups x where x.bank_credit_id = c.id);
end $$;
revoke all on function public.staff_reconciliation(date, date) from public, anon;
grant execute on function public.staff_reconciliation(date, date) to authenticated;

-- The purge also wipes any unused refund account details (specification Section 11).
-- One purge for every way a ticket can end (Section 11). Files in storage are deleted by the server layer first.
-- Leaves the minimal business record: reference, service, price, payment status, dates, file fingerprint, delivery status.
create or replace function public.purge_ticket(p_ticket_id uuid, p_reason text default 'scheduled')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_answers int; v_events int; v_docs int; v_links int; v_reminders int; v_refunds int; v_purged timestamptz;
begin
  select purged_at into v_purged from public.tickets where id = p_ticket_id for update;
  if not found then raise exception 'ticket not found'; end if;
  if v_purged is not null then return jsonb_build_object('already_purged', true); end if;

  perform set_config('app.allow_purge', 'on', true);

  delete from public.ticket_answers where ticket_id = p_ticket_id;      get diagnostics v_answers = row_count;
  delete from public.ticket_events  where ticket_id = p_ticket_id;      get diagnostics v_events = row_count;
  delete from public.secure_links   where ticket_id = p_ticket_id;      get diagnostics v_links = row_count;
  delete from public.reminders      where ticket_id = p_ticket_id;      get diagnostics v_reminders = row_count;
  update public.documents set storage_path = null, original_filename = null, deleted_at = coalesce(deleted_at, now())
   where ticket_id = p_ticket_id;                                       get diagnostics v_docs = row_count;
  update public.payments set sender_name = null where ticket_id = p_ticket_id;
  -- A refund account that was never used is personal data too, and goes with the rest.
  update public.refunds set details_ciphertext = null, details_key_id = null
   where payment_id in (select id from public.payments where ticket_id = p_ticket_id) and details_ciphertext is not null;
  get diagnostics v_refunds = row_count;
  update public.deliveries set last_error = null where ticket_id = p_ticket_id;
  update public.tickets set summary = null, source_page = null, current_stage = null, purged_at = now()
   where id = p_ticket_id;

  insert into public.ticket_events (ticket_id, event_type, actor_type, payload, visible_to_customer)
  values (p_ticket_id, 'purged', 'system', jsonb_build_object('reason', p_reason), true);
  perform set_config('app.allow_purge', 'off', true);

  perform public.audit('system', null, 'ticket_purged', 'ticket', p_ticket_id,
    jsonb_build_object('reason', p_reason, 'answers', v_answers, 'events', v_events, 'documents', v_docs,
                       'secure_links', v_links, 'reminders', v_reminders, 'refund_details', v_refunds));
  return jsonb_build_object('answers', v_answers, 'events', v_events, 'documents', v_docs,
                            'secure_links', v_links, 'reminders', v_reminders, 'refund_details', v_refunds);
end $$;
revoke all on function public.purge_ticket(uuid, text) from public, anon, authenticated;
grant execute on function public.purge_ticket(uuid, text) to service_role;

insert into public.applied_migrations (filename) values ('20261207000100_underpayment_settlement.sql')
on conflict (filename) do nothing;

commit;
