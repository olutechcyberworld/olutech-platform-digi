-- Scheduled job tests (patch 0012). One transaction, rolled back at the end.
\set ON_ERROR_STOP on
begin;

create schema t;
create function t.id(n text) returns uuid language sql immutable as $$ select md5(n)::uuid $$;
create function t.ok(cond boolean, msg text) returns void language plpgsql as
  $$ begin if cond is not true then raise exception 'FAIL: %', msg; end if; raise notice 'PASS %', msg; end $$;

-- Runs one value-returning query as a database role. Returns the value as text, or 'ERROR: ' and the message.
create function t.val(r text, q text) returns text language plpgsql as $$
declare v text;
begin
  execute format('set local role %I', r);
  execute 'select (' || q || ')::text' into v;
  reset role;
  return v;
exception when others then
  reset role;
  return 'ERROR: ' || sqlerrm;
end $$;
-- The same for the server layer, which is the only role allowed to run the jobs.
create function t.svc(q text) returns text language sql as $$ select t.val('service_role', q) $$;

-- A staff call, with the sign-in and the proof the staff functions require (as in the other staff tests).
create function t.proof(p_session uuid) returns text language plpgsql as $$
begin
  return encode(extensions.hmac(p_session::text || ':' || floor(extract(epoch from now()) / 300)::bigint,
                                'test-staff-proof-key-0123456789abcdef', 'sha256'), 'hex');
end $$;
create function t.staff(uid uuid, q text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', 'aal2', 'session_id', uid)::text, true);
  perform set_config('request.headers', json_build_object('x-staff-proof', t.proof(uid))::text, true);
  set local role authenticated;
  execute 'select (' || q || ')::text' into v;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.headers', '', true);
  return v;
exception when others then
  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.headers', '', true);
  return 'ERROR: ' || sqlerrm;
end $$;

-- ===========================================================================
-- Fixtures
-- ===========================================================================
insert into public.staff_users (id, email, full_name, role) values
  (t.id('sAdmin'), 'admin@staff.test', 'Admin', 'admin'),
  (t.id('sOp1'),   'op1@staff.test',   'Operator One', 'operator');

-- Patch 0013: an operator must be assigned to a door. These fixtures serve both doors, as the migration does for staff registered earlier.
insert into public.staff_assignments (staff_id, role, door)
select s.id, s.role, d.door from public.staff_users s cross join (values (1::smallint), (2::smallint)) d(door)
 where s.role in ('operator', 'reviewer') on conflict do nothing;
insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data) values
  (t.id('uAdmin'), 'admin@staff.test', now(), '{"provider":"google"}'),
  (t.id('uOp1'),   'op1@staff.test',   now(), '{"provider":"google"}'),
  (t.id('uA'),     'a@cust.test',      now(), '{"provider":"google"}'),
  (t.id('uN'),     'n@cust.test',      null,  '{"provider":"google"}');
insert into public.staff_sessions (session_id, staff_id) select s.auth_user_id, s.id from public.staff_users s where s.auth_user_id is not null;
insert into public.server_secrets (name, value) values ('staff_proof_key', 'test-staff-proof-key-0123456789abcdef') on conflict (name) do update set value = excluded.value;

create function pg_temp.cust(n text) returns uuid language sql as
  $$ select customer_id from public.customer_identities where auth_user_id = t.id(n) $$;

-- Unpaid requests (section 1 of the tests) and underpaid requests (section 2).
insert into public.tickets (id, ticket_type, customer_id, status, current_stage, assignee_id, is_test) values
  (t.id('tkE1'), 'enquiry', pg_temp.cust('uA'), 'awaiting_payment', 'payment', t.id('sOp1'), true),
  (t.id('tkE2'), 'enquiry', pg_temp.cust('uA'), 'awaiting_payment', 'payment', t.id('sOp1'), true),
  (t.id('tkE3'), 'enquiry', pg_temp.cust('uA'), 'awaiting_payment', 'payment', t.id('sOp1'), true),
  (t.id('tkE4'), 'enquiry', pg_temp.cust('uA'), 'in_progress',      'paid',    t.id('sOp1'), true),
  (t.id('tkE5'), 'enquiry', pg_temp.cust('uA'), 'awaiting_payment', 'payment', t.id('sOp1'), true),
  (t.id('tkE6'), 'enquiry', pg_temp.cust('uA'), 'awaiting_payment', 'payment', t.id('sOp1'), true),
  (t.id('tkE7'), 'enquiry', pg_temp.cust('uA'), 'awaiting_payment', 'payment', t.id('sOp1'), true),
  (t.id('tkU1'), 'enquiry', pg_temp.cust('uA'), 'awaiting_payment', 'payment', t.id('sOp1'), true),
  (t.id('tkU2'), 'enquiry', pg_temp.cust('uA'), 'awaiting_payment', 'payment', t.id('sOp1'), true),
  (t.id('tkU3'), 'enquiry', pg_temp.cust('uA'), 'awaiting_payment', 'payment', t.id('sOp1'), true),
  (t.id('tkU4'), 'enquiry', pg_temp.cust('uA'), 'awaiting_payment', 'payment', t.id('sOp1'), true);
update public.tickets set purged_at = now() where id = t.id('tkE5');

insert into public.payments (id, ticket_id, payment_method_id, amount_expected_minor, status, expires_at, claimed_paid_at, amount_claimed_minor)
  select v.pid, v.tid, m.id, 500000, v.st, v.exp, case when v.st = 'awaiting_confirmation' then now() - interval '2 hours' end,
         case when v.st = 'awaiting_confirmation' then 500000 end
    from public.payment_methods m,
         (values (t.id('payE1'), t.id('tkE1'), 'pending',               now() - interval '3 hours'),
                 (t.id('payE2'), t.id('tkE2'), 'pending',               now() + interval '2 days'),
                 (t.id('payE3'), t.id('tkE3'), 'awaiting_confirmation', now() - interval '1 day'),
                 (t.id('payE4'), t.id('tkE4'), 'pending',               now() - interval '3 hours'),
                 (t.id('payE5'), t.id('tkE5'), 'pending',               now() - interval '3 hours'),
                 (t.id('payE6'), t.id('tkE6'), 'pending',               now() - interval '2 hours'),
                 (t.id('payE7'), t.id('tkE7'), 'pending',               now() - interval '1 hour')) v(pid, tid, st, exp)
   where m.code = 'bank_transfer';
insert into public.payments (id, ticket_id, payment_method_id, amount_expected_minor, status, amount_received_minor, confirmed_at, settle_by, topup_claimed_at, sender_name)
  select v.pid, v.tid, m.id, 500000, 'underpaid', 100000, now() - interval '4 days', v.sb, v.tc, 'Part Payer'
    from public.payment_methods m,
         (values (t.id('payU1'), t.id('tkU1'), now() - interval '1 day',  null::timestamptz),
                 (t.id('payU2'), t.id('tkU2'), now() - interval '1 day',  null::timestamptz),
                 (t.id('payU3'), t.id('tkU3'), now() - interval '1 day',  now() - interval '2 days'),
                 (t.id('payU4'), t.id('tkU4'), now() + interval '2 days', null::timestamptz)) v(pid, tid, sb, tc)
   where m.code = 'bank_transfer';
-- tkU2 has a refund request waiting to be paid.
insert into public.refunds (payment_id, amount_minor, reason, status, requested_by_customer, details_ciphertext, details_key_id)
values (t.id('payU2'), 100000, 'test', 'requested', pg_temp.cust('uA'), decode(repeat('ab', 40), 'hex'), 'k1');

do $$
declare n int; v text; d timestamptz; r record; tk text;
begin
  -- ===================================================================================================================
  -- 0. Setting, run log, and who may call what
  -- ===================================================================================================================
  select count(*) into n from public.app_settings where key = 'unpaid_purge_hours' and value = '24'::jsonb;
  perform t.ok(n = 1, 'SJ-0a the unpaid purge window setting exists with its default of 24 hours');

  perform t.ok((select relrowsecurity from pg_class where oid = 'public.job_runs'::regclass), 'SJ-0b row-level security is on for the job log');
  perform t.ok(not has_table_privilege('anon', 'public.job_runs', 'select') and not has_table_privilege('authenticated', 'public.job_runs', 'select')
               and not has_table_privilege('authenticated', 'public.job_runs', 'insert'), 'SJ-0c browser roles have no access to the job log');

  -- Every job function is closed to visitors, customers and staff, and open only to the server layer.
  for r in select p.oid::regprocedure::text as sig from pg_proc p join pg_namespace s on s.oid = p.pronamespace
            where s.nspname = 'public' and (p.proname like 'job\_%' or p.proname = 'record_job_run' or p.proname = 'job_status') loop
    if has_function_privilege('anon', r.sig, 'execute') or has_function_privilege('authenticated', r.sig, 'execute') then
      raise exception 'FAIL: % can be executed by a browser role', r.sig;
    end if;
    if not has_function_privilege('service_role', r.sig, 'execute') then raise exception 'FAIL: % cannot be executed by the server layer', r.sig; end if;
  end loop;
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
   where s.nspname = 'public' and (p.proname like 'job\_%' or p.proname = 'record_job_run');
  perform t.ok(n = 10, 'SJ-0d exactly the ten job functions exist, and none is open to a browser role (' || n || ' found)');
  v := t.staff(t.id('uAdmin'), 'public.job_expire_unpaid(5)');
  perform t.ok(v like 'ERROR: permission denied%', 'SJ-0e even a signed-in admin cannot run a job from the browser side');

  -- ===================================================================================================================
  -- 1. Unpaid expiry
  -- ===================================================================================================================
  v := t.svc('public.job_expire_unpaid(1)');
  perform t.ok(v = '1', 'SJ-1a the limit is honoured: one run with limit 1 expires one request (' || v || ')');
  perform t.ok((select status from public.payments where id = t.id('payE1')) = 'expired', 'SJ-1b the oldest expired request is the one taken first');
  perform t.ok((select status from public.payments where id = t.id('payE6')) = 'pending', 'SJ-1c the next one waits for the next batch');

  v := t.svc('public.job_expire_unpaid(20)');
  perform t.ok(v = '2', 'SJ-1d the next run expires the remaining two (' || v || ')');
  select status, close_reason, purge_due_at into r from public.tickets where id = t.id('tkE1');
  perform t.ok(r.status = 'expired' and r.close_reason = 'unpaid_expiry', 'SJ-1e the ticket is closed as unpaid_expiry');
  perform t.ok(r.purge_due_at > now() + interval '23 hours' and r.purge_due_at < now() + interval '25 hours', 'SJ-1f the purge is due about 24 hours later, so an operator can still reopen it');

  perform t.ok((select status from public.payments where id = t.id('payE2')) = 'pending' and (select status from public.tickets where id = t.id('tkE2')) = 'awaiting_payment',
               'SJ-1g a request still inside its payment window is untouched');
  perform t.ok((select status from public.payments where id = t.id('payE3')) = 'awaiting_confirmation' and (select status from public.tickets where id = t.id('tkE3')) = 'awaiting_payment',
               'SJ-1h a payment the customer has claimed never expires on a timer, even long after its window');
  perform t.ok((select status from public.payments where id = t.id('payE4')) = 'pending' and (select status from public.tickets where id = t.id('tkE4')) = 'in_progress',
               'SJ-1i a ticket that is no longer awaiting payment is untouched');
  perform t.ok((select status from public.payments where id = t.id('payE5')) = 'pending', 'SJ-1j a purged ticket is untouched');

  perform t.ok((select count(*) from public.ticket_events where ticket_id = t.id('tkE1') and event_type = 'payment_expired' and visible_to_customer) = 1
               and (select count(*) from public.audit_log where action = 'expire payment' and entity_id = t.id('payE1')) = 1,
               'SJ-1k the customer sees one event and the audit log has one row');

  v := t.svc('public.job_expire_unpaid(20)');
  perform t.ok(v = '0', 'SJ-1l a second run finds nothing more to expire');

  -- A late claim after the job has run is refused; an operator can still reopen within the window.
  v := t.svc(format('(select count(*) from public.claim_payment(%L, (select reference from public.payments where id = %L), ''Late Payer'', 500000, now() - interval ''1 hour''))', pg_temp.cust('uA'), t.id('payE1')));
  perform t.ok(v like '%not_claimable%', 'SJ-1m a customer cannot claim on a payment the job has expired');
  v := t.staff(t.id('uOp1'), format('public.reopen_payment(%L, ''Customer sent proof by phone'')', t.id('payE1')));
  perform t.ok(v not like 'ERROR%', 'SJ-1n an operator can reopen it within the window');
  select p.status, t.status as ts, t.purge_due_at into r from public.payments p join public.tickets t on t.id = p.ticket_id where p.id = t.id('payE1');
  perform t.ok(r.status = 'pending' and r.ts = 'awaiting_payment' and r.purge_due_at is null, 'SJ-1o reopening restores the request and cancels its purge date');
  v := t.svc('public.job_expire_unpaid(20)');
  perform t.ok(v = '0', 'SJ-1p a reopened request is not expired again until its new window ends');

  -- The window is a setting, clamped between 1 and 72 hours.
  update public.payments set status = 'pending', expires_at = now() - interval '1 hour' where id = t.id('payE1');
  update public.tickets set status = 'awaiting_payment', close_reason = null, purge_due_at = null where id = t.id('tkE1');
  update public.app_settings set value = '48'::jsonb where key = 'unpaid_purge_hours';
  perform t.svc('public.job_expire_unpaid(20)');
  select purge_due_at into d from public.tickets where id = t.id('tkE1');
  perform t.ok(d > now() + interval '47 hours' and d < now() + interval '49 hours', 'SJ-1q the setting changes the window (48 hours)');
  update public.payments set status = 'pending', expires_at = now() - interval '1 hour' where id = t.id('payE1');
  update public.tickets set status = 'awaiting_payment', close_reason = null, purge_due_at = null where id = t.id('tkE1');
  update public.app_settings set value = '0'::jsonb where key = 'unpaid_purge_hours';
  perform t.svc('public.job_expire_unpaid(20)');
  select purge_due_at into d from public.tickets where id = t.id('tkE1');
  perform t.ok(d > now() + interval '59 minutes' and d < now() + interval '61 minutes', 'SJ-1r a zero cannot make the purge immediate: the floor is one hour');
  update public.payments set status = 'pending', expires_at = now() - interval '1 hour' where id = t.id('payE1');
  update public.tickets set status = 'awaiting_payment', close_reason = null, purge_due_at = null where id = t.id('tkE1');
  update public.app_settings set value = '5000'::jsonb where key = 'unpaid_purge_hours';
  perform t.svc('public.job_expire_unpaid(20)');
  select purge_due_at into d from public.tickets where id = t.id('tkE1');
  perform t.ok(d > now() + interval '71 hours' and d < now() + interval '73 hours', 'SJ-1s and a huge value cannot keep data longer than 72 hours');
  update public.app_settings set value = '24'::jsonb where key = 'unpaid_purge_hours';

  -- ===================================================================================================================
  -- 2. Unsettled underpayments
  -- ===================================================================================================================
  v := t.svc('public.job_expire_underpaid(20)');
  perform t.ok(v = '1', 'SJ-2a exactly one underpayment closes (' || v || ')');
  select p.status as ps, p.amount_received_minor as got, t.status as ts, t.close_reason, t.purge_due_at into r
    from public.payments p join public.tickets t on t.id = p.ticket_id where p.id = t.id('payU1');
  perform t.ok(r.ts = 'expired' and r.close_reason = 'unpaid_expiry' and r.purge_due_at > now() + interval '23 hours', 'SJ-2b the ticket closes as unpaid with a purge date');
  perform t.ok(r.ps = 'underpaid' and r.got = 100000, 'SJ-2c the payment stays underpaid with the amount received, so the money stays in the business record');
  perform t.ok((select status from public.tickets where id = t.id('tkU2')) = 'awaiting_payment', 'SJ-2d an underpayment with a refund request waiting is never closed, so the sealed details are not lost');
  perform t.ok((select status from public.tickets where id = t.id('tkU3')) = 'awaiting_payment', 'SJ-2e an underpayment with a top-up claim waiting for an operator is not closed');
  perform t.ok((select status from public.tickets where id = t.id('tkU4')) = 'awaiting_payment', 'SJ-2f an underpayment still inside its settle-by date is not closed');
  perform t.ok((select count(*) from public.ticket_events where ticket_id = t.id('tkU1') and event_type = 'payment_expired' and payload ->> 'reason' = 'underpaid_not_settled') = 1, 'SJ-2g the customer sees why it closed');
  v := t.svc('public.job_expire_underpaid(20)');
  perform t.ok(v = '0', 'SJ-2h a second run closes nothing more');

  -- Once closed, the request cannot be settled in the short time before its data is purged.
  v := t.svc(format('(select count(*) from public.claim_payment(%L, (select reference from public.payments where id = %L), ''Late Payer'', 400000, now() - interval ''1 hour''))', pg_temp.cust('uA'), t.id('payU1')));
  perform t.ok(v like '%ticket_closed%', 'SJ-2i a top-up claim on a closed request is refused (' || v || ')');
  insert into public.bank_credits (id, credited_at, amount_minor, sender_name, bank_reference) values (t.id('crLate'), now(), 400000, 'Late Payer', 'LATE-1');
  v := t.staff(t.id('uAdmin'), format('(select count(*) from public.confirm_topup(%L, %L))', t.id('payU1'), t.id('crLate')));
  perform t.ok(v like '%ticket_closed%', 'SJ-2j a top-up cannot be confirmed on a closed request (' || v || ')');
  v := t.svc(format('(select count(*) from public.request_refund(%L, (select reference from public.tickets where id = %L), decode(repeat(''ab'', 40), ''hex''), ''k1''))', pg_temp.cust('uA'), t.id('tkU1')));
  perform t.ok(v like '%ticket_closed%', 'SJ-2k a refund cannot be requested on a closed request (' || v || ')');
  perform t.ok((select status from public.payments where id = t.id('payU1')) = 'underpaid' and (select amount_received_minor from public.payments where id = t.id('payU1')) = 100000,
               'SJ-2l the failed attempts changed nothing');
  -- The purge itself must still be able to clear the sender name of that closed underpayment.
  perform public.purge_ticket(t.id('tkU1'));
  perform t.ok((select sender_name from public.payments where id = t.id('payU1')) is null and (select status from public.payments where id = t.id('payU1')) = 'underpaid',
               'SJ-2m the purge clears the sender name and leaves the payment record');

  -- ===================================================================================================================
  -- 3. Tickets waiting on the customer
  -- ===================================================================================================================
  insert into public.tickets (id, ticket_type, customer_id, status, hold_until, is_test) values
    (t.id('tkW1'), 'enquiry', pg_temp.cust('uA'), 'awaiting_customer', now() - interval '1 hour', true),
    (t.id('tkW2'), 'enquiry', pg_temp.cust('uA'), 'on_hold',           now() - interval '1 hour', true),
    (t.id('tkW3'), 'enquiry', pg_temp.cust('uA'), 'awaiting_customer', null,                      true),
    (t.id('tkW4'), 'enquiry', pg_temp.cust('uA'), 'awaiting_customer', now() + interval '1 day',  true),
    (t.id('tkW5'), 'enquiry', pg_temp.cust('uA'), 'in_progress',       now() - interval '1 hour', true),
    (t.id('tkW6'), 'enquiry', pg_temp.cust('uA'), 'awaiting_customer', null,                      true);
  -- The ticket trigger stamps updated_at on every change, so it is switched off for this one fixture.
  alter table public.tickets disable trigger tickets_before_write;
  update public.tickets set updated_at = now() - interval '15 days' where id = t.id('tkW3');
  alter table public.tickets enable trigger tickets_before_write;

  v := t.svc('public.job_expire_waiting(20)');
  perform t.ok(v = '3', 'SJ-3a three waiting tickets close: two past their date and one idle past the hold limit (' || v || ')');
  select status, close_reason, purge_due_at into r from public.tickets where id = t.id('tkW1');
  perform t.ok(r.status = 'closed' and r.close_reason = 'abandoned' and r.purge_due_at <= now(), 'SJ-3b an awaiting-customer ticket closes as abandoned and is due for purge at once');
  perform t.ok((select close_reason from public.tickets where id = t.id('tkW2')) = 'hold_timeout', 'SJ-3c an on-hold ticket closes as hold_timeout');
  perform t.ok((select close_reason from public.tickets where id = t.id('tkW3')) = 'abandoned', 'SJ-3d with no date of its own, the hold limit counts from the last change');
  perform t.ok((select status from public.tickets where id = t.id('tkW4')) = 'awaiting_customer', 'SJ-3e a ticket whose date is still ahead is untouched');
  perform t.ok((select status from public.tickets where id = t.id('tkW5')) = 'in_progress', 'SJ-3f a ticket that is not waiting on the customer is untouched, whatever its date');
  perform t.ok((select status from public.tickets where id = t.id('tkW6')) = 'awaiting_customer', 'SJ-3g a recently changed ticket with no date is untouched');
  update public.app_settings set value = '0'::jsonb where key = 'hold_max_days';
  alter table public.tickets disable trigger tickets_before_write;
  update public.tickets set updated_at = now() - interval '6 hours' where id = t.id('tkW6');
  alter table public.tickets enable trigger tickets_before_write;
  v := t.svc('public.job_expire_waiting(20)');
  perform t.ok(v = '0', 'SJ-3h a zero hold limit cannot close a ticket changed six hours ago: the floor is one day (' || v || ')');
  alter table public.tickets disable trigger tickets_before_write;
  update public.tickets set updated_at = now() - interval '2 days' where id = t.id('tkW6');
  alter table public.tickets enable trigger tickets_before_write;
  v := t.svc('public.job_expire_waiting(20)');
  perform t.ok(v = '1', 'SJ-3i but one idle for two days does close, because the floor is one day (' || v || ')');
  update public.app_settings set value = '14'::jsonb where key = 'hold_max_days';

  -- ===================================================================================================================
  -- 4. The purge, in two steps
  -- ===================================================================================================================
  insert into public.tickets (id, ticket_type, customer_id, status, purge_due_at, is_test, close_reason, summary) values
    (t.id('tkP1'), 'enquiry', pg_temp.cust('uA'), 'completed', now() - interval '2 hours', true, 'customer_confirmed', 'Some summary'),
    (t.id('tkP2'), 'enquiry', pg_temp.cust('uA'), 'completed', now() + interval '2 days',  true, 'customer_confirmed', null),
    (t.id('tkP3'), 'enquiry', pg_temp.cust('uA'), 'completed', now() - interval '3 hours', true, 'customer_confirmed', null),
    (t.id('tkP4'), 'enquiry', pg_temp.cust('uA'), 'awaiting_payment', now() - interval '1 hour', true, null, null),
    (t.id('tkP5'), 'enquiry', pg_temp.cust('uA'), 'completed', now() - interval '1 hour', true, 'customer_confirmed', null);
  update public.tickets set purged_at = now() - interval '1 hour' where id = t.id('tkP3');
  insert into public.documents (ticket_id, kind, storage_path, original_filename, mime_type, size_bytes, checksum_sha256) values
    (t.id('tkP1'), 'upload',      'tickets/' || t.id('tkP1') || '/f1', 'cv.pdf',  'application/pdf', 100, repeat('ab', 32)),
    (t.id('tkP1'), 'deliverable', 'tickets/' || t.id('tkP1') || '/f2', 'out.pdf', 'application/pdf', 100, repeat('cd', 32)),
    (t.id('tkP1'), 'upload',      null,                                 null,      'application/pdf', 100, repeat('ef', 32)),
    (t.id('tkP5'), 'upload',      'tickets/' || t.id('tkP5') || '/g1', 'x.pdf',   'application/pdf', 100, repeat('12', 32));
  insert into public.ticket_answers (ticket_id, field_key, value) values (t.id('tkP1'), 'full_name', '"Ada Obi"'), (t.id('tkP5'), 'full_name', '"Boom Person"');
  insert into public.ticket_events (ticket_id, event_type, actor_type, payload) values (t.id('tkP1'), 'note', 'staff', '{"note":"x"}');
  insert into public.reminders (ticket_id, kind, scheduled_for, status) values
    (t.id('tkP1'), 'deletion_warning_1', now() - interval '3 days', 'sent'),
    (t.id('tkP1'), 'deletion_warning_2', now() - interval '1 day', 'scheduled'),
    (t.id('tkP1'), 'post_deletion_notice', now() - interval '2 hours', 'scheduled');
  insert into public.payments (id, ticket_id, payment_method_id, amount_expected_minor, status, amount_received_minor, confirmed_at, sender_name)
    select t.id('payP1'), t.id('tkP1'), m.id, 500000, 'paid', 500000, now() - interval '5 days', 'Ada Obi' from public.payment_methods m where m.code = 'bank_transfer';
  -- tkP4 is due, but has a refund request waiting to be paid.
  insert into public.payments (id, ticket_id, payment_method_id, amount_expected_minor, status, amount_received_minor, confirmed_at, settle_by)
    select t.id('payP4'), t.id('tkP4'), m.id, 500000, 'underpaid', 100000, now() - interval '5 days', now() + interval '1 day' from public.payment_methods m where m.code = 'bank_transfer';
  insert into public.refunds (payment_id, amount_minor, reason, status, requested_by_customer, details_ciphertext, details_key_id)
  values (t.id('payP4'), 100000, 'test', 'requested', pg_temp.cust('uA'), decode(repeat('ab', 40), 'hex'), 'k1');

  select count(*) into n from public.job_due_for_purge(50) j where j.out_ticket_id in (t.id('tkP1'), t.id('tkP5'));
  perform t.ok(n = 2, 'SJ-4a the two completed, overdue tickets are listed');
  select count(*) into n from public.job_due_for_purge(50) j where j.out_ticket_id in (t.id('tkP2'), t.id('tkP3'), t.id('tkP4'));
  perform t.ok(n = 0, 'SJ-4b a ticket not yet due, one already purged, and one with a refund waiting are never listed');
  select out_paths into r from public.job_due_for_purge(50) j where j.out_ticket_id = t.id('tkP1');
  perform t.ok(r.out_paths = array['tickets/' || t.id('tkP1') || '/f1', 'tickets/' || t.id('tkP1') || '/f2'], 'SJ-4c the listing carries the stored file paths, and leaves out a document with no file');
  select count(*) into n from public.job_due_for_purge(1);
  perform t.ok(n = 1, 'SJ-4d the limit is honoured');

  -- A failing purge for one ticket must not stop another, and must leave the failing ticket exactly as it was.
  create function t.boom() returns trigger language plpgsql as $f$ begin raise exception 'boom: Boom Person'; end $f$;
  create trigger boom before delete on public.ticket_answers for each row when (old.ticket_id = t.id('tkP5')) execute function t.boom();
  select count(*) into n from public.job_purge_tickets(array[t.id('tkP5'), t.id('tkP1')]) j where j.out_ok;
  perform t.ok(n = 1, 'SJ-4e one ticket fails and the other is still purged');
  select out_error into r from public.job_purge_tickets(array[t.id('tkP5')]) j;
  perform t.ok(r.out_error = 'sqlstate_P0001', 'SJ-4f the failure is reported as a state code only, never the message that quotes a name (' || r.out_error || ')');
  perform t.ok((select purged_at from public.tickets where id = t.id('tkP5')) is null and (select count(*) from public.ticket_answers where ticket_id = t.id('tkP5')) = 1,
               'SJ-4g the failed ticket is untouched: its answer is still there and it is not marked purged');
  drop trigger boom on public.ticket_answers;
  select count(*) into n from public.job_purge_tickets(array[t.id('tkP5')]) j where j.out_ok;
  perform t.ok(n = 1, 'SJ-4h once the fault is gone, the next run purges it');

  -- What the purge leaves.
  perform t.ok((select purged_at from public.tickets where id = t.id('tkP1')) is not null and (select summary from public.tickets where id = t.id('tkP1')) is null, 'SJ-4i the ticket is marked purged and its summary cleared');
  perform t.ok((select count(*) from public.ticket_answers where ticket_id = t.id('tkP1')) = 0, 'SJ-4j its answers are gone');
  perform t.ok((select count(*) from public.documents where ticket_id = t.id('tkP1') and storage_path is not null) = 0
               and (select count(*) from public.documents where ticket_id = t.id('tkP1') and checksum_sha256 is not null) = 3, 'SJ-4k file paths are cleared and the checksums stay');
  perform t.ok((select sender_name from public.payments where id = t.id('payP1')) is null and (select status from public.payments where id = t.id('payP1')) = 'paid', 'SJ-4l the sender name is cleared and the payment record stays');
  perform t.ok((select count(*) from public.reminders where ticket_id = t.id('tkP1') and kind <> 'post_deletion_notice') = 0
               and (select count(*) from public.reminders where ticket_id = t.id('tkP1') and kind = 'post_deletion_notice' and status = 'scheduled') = 1,
               'SJ-4m the warnings go, and the notice that the files were deleted stays until it is sent');
  perform t.ok((select count(*) from public.audit_log where action = 'ticket_purged' and entity_id = t.id('tkP1') and detail ->> 'reason' = 'scheduled:customer_confirmed') = 1, 'SJ-4n the audit log records why: scheduled, and how the ticket ended');

  -- The others.
  select out_ok, out_error into r from public.job_purge_tickets(array[t.id('tkP1')]) j;
  perform t.ok(r.out_ok, 'SJ-4o purging an already purged ticket is a success, not an error');
  select out_ok, out_error into r from public.job_purge_tickets(array[t.id('tkP2')]) j;
  perform t.ok(not r.out_ok and r.out_error = 'not_due' and (select purged_at from public.tickets where id = t.id('tkP2')) is null, 'SJ-4p a ticket that is not due is refused and left alone');
  select out_ok, out_error into r from public.job_purge_tickets(array[t.id('tkP4')]) j;
  perform t.ok(not r.out_ok and r.out_error = 'refund_open' and (select count(*) from public.refunds where payment_id = t.id('payP4') and details_ciphertext is not null) = 1,
               'SJ-4q a ticket with a refund waiting to be paid is refused, and the sealed details survive');
  select out_ok, out_error into r from public.job_purge_tickets(array[gen_random_uuid()]) j;
  perform t.ok(not r.out_ok and r.out_error = 'not_found', 'SJ-4r an unknown ticket is reported, not raised');
  v := t.svc('(select count(*) from public.job_purge_tickets(array[]::uuid[]))');
  perform t.ok(v = '0', 'SJ-4s an empty list does nothing');
  v := t.svc('(select count(*) from public.job_purge_tickets(null))');
  perform t.ok(v = '0', 'SJ-4t and neither does null');

  -- ===================================================================================================================
  -- 5. Reminders
  -- ===================================================================================================================
  insert into public.tickets (id, ticket_type, customer_id, status, purge_due_at, is_test, delivered_at) values
    (t.id('kA'), 'enquiry', pg_temp.cust('uA'), 'delivered', now() + interval '2 days',   false, now() - interval '12 days'),  -- first warning due
    (t.id('kB'), 'enquiry', pg_temp.cust('uA'), 'delivered', now() + interval '12 hours', true,  now() - interval '13 days'),  -- both warnings due
    (t.id('kC'), 'enquiry', pg_temp.cust('uA'), 'completed', now() + interval '20 hours', false, now() - interval '5 days'),   -- customer already confirmed
    (t.id('kD'), 'enquiry', pg_temp.cust('uA'), 'delivered', now() - interval '1 hour',   false, now() - interval '15 days'),  -- deletion date already passed
    (t.id('kE'), 'enquiry', pg_temp.cust('uA'), 'completed', now() - interval '2 hours',  false, now() - interval '15 days'),  -- will be purged: notice due
    (t.id('kF'), 'enquiry', pg_temp.cust('uA'), 'completed', now() + interval '1 hour',   false, now() - interval '15 days'),  -- notice time passed but not purged
    (t.id('kG'), 'enquiry', pg_temp.cust('uN'), 'delivered', now() + interval '2 days',   false, now() - interval '12 days');  -- customer has no verified address
  update public.tickets set purged_at = now() - interval '1 hour' where id = t.id('kE');
  insert into public.reminders (ticket_id, kind, scheduled_for, status) values
    (t.id('kA'), 'deletion_warning_1',  now() - interval '1 day',   'scheduled'),
    (t.id('kA'), 'deletion_warning_2',  now() + interval '1 day',   'scheduled'),
    (t.id('kA'), 'post_deletion_notice', now() + interval '2 days', 'scheduled'),
    (t.id('kB'), 'deletion_warning_1',  now() - interval '2 days',  'scheduled'),
    (t.id('kB'), 'deletion_warning_2',  now() - interval '1 hour',  'scheduled'),
    (t.id('kC'), 'deletion_warning_1',  now() - interval '1 day',   'scheduled'),
    (t.id('kD'), 'deletion_warning_2',  now() - interval '2 hours', 'scheduled'),
    (t.id('kE'), 'post_deletion_notice', now() - interval '2 hours', 'scheduled'),
    (t.id('kF'), 'post_deletion_notice', now() - interval '1 hour',  'scheduled'),
    (t.id('kG'), 'deletion_warning_1',  now() - interval '1 day',   'scheduled');

  create temp table claimed on commit drop as select * from public.job_claim_reminders(50);
  perform t.ok((select count(*) from claimed) = 4, 'SJ-5a exactly four reminders are due and valid: three here and the notice of the ticket purged in section 4 (' || (select count(*) from claimed) || ')');
  perform t.ok((select count(*) from claimed c join public.reminders rm on rm.id = c.out_reminder_id join public.tickets k on k.id = rm.ticket_id where k.id = t.id('kA') and c.out_kind = 'deletion_warning_1') = 1, 'SJ-5b a first warning is sent while the deletion date is ahead');
  perform t.ok((select count(*) from claimed c join public.reminders rm on rm.id = c.out_reminder_id where rm.ticket_id = t.id('kB') and c.out_kind = 'deletion_warning_2') = 1, 'SJ-5c when both warnings are due, the later one is sent');
  perform t.ok((select status from public.reminders where ticket_id = t.id('kB') and kind = 'deletion_warning_1') = 'skipped', 'SJ-5d and the earlier one is skipped, so the customer is not sent two');
  perform t.ok((select status from public.reminders where ticket_id = t.id('kC') and kind = 'deletion_warning_1') = 'skipped', 'SJ-5e a warning is skipped once the customer has confirmed and the ticket is completed');
  perform t.ok((select status from public.reminders where ticket_id = t.id('kD') and kind = 'deletion_warning_2') = 'skipped', 'SJ-5f a warning whose deletion date has passed is skipped, not sent late');
  perform t.ok((select count(*) from claimed c join public.reminders rm on rm.id = c.out_reminder_id where rm.ticket_id = t.id('kE') and c.out_kind = 'post_deletion_notice') = 1, 'SJ-5g the after-deletion notice is sent once the ticket has been purged');
  perform t.ok((select status from public.reminders where ticket_id = t.id('kF') and kind = 'post_deletion_notice') = 'scheduled'
               and (select count(*) from claimed c join public.reminders rm on rm.id = c.out_reminder_id where rm.ticket_id = t.id('kF')) = 0, 'SJ-5h the notice is held back while the files are not yet deleted');
  perform t.ok((select status from public.reminders where ticket_id = t.id('kG')) = 'skipped', 'SJ-5i a customer with no verified address gets nothing, and the reminder is skipped');
  perform t.ok((select count(*) from claimed where out_email = 'a@cust.test') = 4 and (select count(*) from claimed where out_is_test) = 2, 'SJ-5j the address and the test flag come back with each reminder');
  perform t.ok((select status from public.reminders where ticket_id = t.id('kA') and kind = 'deletion_warning_2') = 'scheduled', 'SJ-5k a later warning that is not yet due is left scheduled');

  v := t.svc('(select count(*) from public.job_claim_reminders(1))');
  perform t.ok(v = '1', 'SJ-5l the limit is honoured (' || v || ')');

  -- Recording the results.
  select jsonb_agg(jsonb_build_object('id', out_reminder_id, 'ok', out_kind = 'post_deletion_notice')) into r from claimed;
  v := t.svc(format('public.job_record_reminders(%L::jsonb)', (select jsonb_agg(jsonb_build_object('id', out_reminder_id, 'ok', out_kind = 'post_deletion_notice',
                                                                                                           'error', 'resend:rate_limited', 'retryable', true)) from claimed)));
  perform t.ok(v::jsonb = '{"sent": 2, "retry": 2, "failed": 0}'::jsonb, 'SJ-5m two notices sent and two warnings to try again (' || v || ')');
  perform t.ok((select status from public.reminders where ticket_id = t.id('kE') and kind = 'post_deletion_notice') = 'sent'
               and (select sent_at from public.reminders where ticket_id = t.id('kE') and kind = 'post_deletion_notice') is not null
               and (select attempts from public.reminders where ticket_id = t.id('kE') and kind = 'post_deletion_notice') = 1, 'SJ-5n a sent reminder carries its time and one attempt');
  perform t.ok((select status from public.reminders where ticket_id = t.id('kA') and kind = 'deletion_warning_1') = 'scheduled'
               and (select attempts from public.reminders where ticket_id = t.id('kA') and kind = 'deletion_warning_1') = 1
               and (select last_error from public.reminders where ticket_id = t.id('kA') and kind = 'deletion_warning_1') = 'resend:rate_limited', 'SJ-5o a retryable failure stays scheduled with the error code and the attempt counted');

  -- A sent reminder is never claimed again, and a repeated report cannot change it.
  perform t.ok((select count(*) from public.job_claim_reminders(50) j where j.out_reminder_id = (select id from public.reminders where ticket_id = t.id('kE') and kind = 'post_deletion_notice')) = 0, 'SJ-5p a sent reminder is not returned again');
  v := t.svc(format('public.job_record_reminders(%L::jsonb)', jsonb_build_array(jsonb_build_object('id', (select id from public.reminders where ticket_id = t.id('kE') and kind = 'post_deletion_notice'), 'ok', false, 'error', 'late', 'retryable', true))));
  perform t.ok(v::jsonb = '{"sent": 0, "retry": 0, "failed": 0}'::jsonb and (select status from public.reminders where ticket_id = t.id('kE') and kind = 'post_deletion_notice') = 'sent', 'SJ-5q a late failure report cannot undo a sent reminder');

  -- Failures end: a failure that cannot clear fails at once, and the fifth failure fails.
  v := t.svc(format('public.job_record_reminders(%L::jsonb)', jsonb_build_array(jsonb_build_object('id', (select id from public.reminders where ticket_id = t.id('kB') and kind = 'deletion_warning_2'), 'ok', false, 'error', 'resend:invalid_from', 'retryable', false))));
  perform t.ok(v::jsonb = '{"sent": 0, "retry": 0, "failed": 1}'::jsonb and (select status from public.reminders where ticket_id = t.id('kB') and kind = 'deletion_warning_2') = 'failed', 'SJ-5r a failure that cannot clear marks the reminder failed at once');
  update public.reminders set attempts = 4 where ticket_id = t.id('kA') and kind = 'deletion_warning_1';
  v := t.svc(format('public.job_record_reminders(%L::jsonb)', jsonb_build_array(jsonb_build_object('id', (select id from public.reminders where ticket_id = t.id('kA') and kind = 'deletion_warning_1'), 'ok', false, 'error', 'resend:network_error', 'retryable', true))));
  perform t.ok(v::jsonb = '{"sent": 0, "retry": 0, "failed": 1}'::jsonb and (select attempts from public.reminders where ticket_id = t.id('kA') and kind = 'deletion_warning_1') = 5, 'SJ-5s the fifth failure marks it failed');
  v := t.svc('public.job_record_reminders(''{"not":"an array"}''::jsonb)');
  perform t.ok(v like '%invalid_results%', 'SJ-5t a malformed report is refused');
  update public.reminders set status = 'scheduled', attempts = 5 where ticket_id = t.id('kA') and kind = 'deletion_warning_1';
  perform t.ok((select count(*) from public.job_claim_reminders(50) j where j.out_reminder_id = (select id from public.reminders where ticket_id = t.id('kA') and kind = 'deletion_warning_1')) = 0, 'SJ-5u a reminder that has used five attempts is never returned');

  -- ===================================================================================================================
  -- 6. Files left behind
  -- ===================================================================================================================
  create schema storage;
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text not null, name text not null, created_at timestamptz not null default now());
  insert into public.documents (ticket_id, kind, storage_path, original_filename, mime_type, size_bytes, checksum_sha256)
  values (t.id('kA'), 'upload', 'tickets/keep/1', 'a.pdf', 'application/pdf', 1, repeat('ab', 32));
  insert into storage.objects (bucket_id, name, created_at) values
    ('ticket-files', 'tickets/keep/1',   now() - interval '3 days'),  -- referenced by a document
    ('ticket-files', 'tickets/old/1',    now() - interval '3 days'),  -- orphan
    ('ticket-files', 'tickets/old/2',    now() - interval '2 days'),  -- orphan
    ('ticket-files', 'tickets/new/1',    now() - interval '10 minutes'), -- too recent: upload may be about to be registered
    ('other-bucket', 'tickets/old/3',    now() - interval '3 days'),  -- another bucket
    ('ticket-files', 'logos/old/4',      now() - interval '3 days');  -- not a ticket file
  v := t.svc('(select string_agg(out_name, '','' order by out_name) from public.job_orphan_files(24, 50))');
  perform t.ok(v = 'tickets/old/1,tickets/old/2', 'SJ-6a only old, unreferenced ticket files in the right bucket are listed (' || v || ')');
  v := t.svc('(select count(*) from public.job_orphan_files(24, 1))');
  perform t.ok(v = '1', 'SJ-6b the limit is honoured');
  v := t.svc('(select count(*) from public.job_orphan_files(0, 50))');
  perform t.ok(v = '2', 'SJ-6c a zero age cannot list a ten-minute-old file: the floor is one hour (' || v || ')');

  -- ===================================================================================================================
  -- 7. The run log and the health signal
  -- ===================================================================================================================
  v := t.svc('(select count(*) from public.job_status() where out_last_run_at is null and out_last_ok_at is null)');
  perform t.ok(v = '2', 'SJ-7a with no runs, both jobs show as never run');
  perform t.svc('public.record_job_run(''hourly'', now() - interval ''3 hours'', true, ''{"purged": 2}''::jsonb)');
  update public.job_runs set finished_at = now() - interval '3 hours' where job = 'hourly' and ok;
  perform t.svc('public.record_job_run(''hourly'', now() - interval ''1 minute'', false, ''{"error": "x"}''::jsonb)');
  select out_last_run_at, out_last_ok_at into r from public.job_status() where out_job = 'hourly';
  perform t.ok(r.out_last_run_at > now() - interval '5 minutes' and r.out_last_ok_at < now() - interval '1 hour', 'SJ-7b a failed run moves the last-run time but not the last-success time');
  perform t.ok((select out_last_run_at from public.job_status() where out_job = 'daily') is null, 'SJ-7c the daily job is unaffected by hourly runs');
  v := t.svc('public.record_job_run(''weekly'', now(), true, ''{}''::jsonb)');
  perform t.ok(v like '%invalid_job%', 'SJ-7d an unknown job name is refused');
  insert into public.job_runs (job, started_at, finished_at, ok) values ('daily', now() - interval '50 days', now() - interval '50 days', true);
  perform t.svc('public.record_job_run(''daily'', now(), true, ''{}''::jsonb)');
  perform t.ok((select count(*) from public.job_runs where finished_at < now() - interval '45 days') = 0, 'SJ-7e runs older than 45 days are removed');
  perform t.ok((select count(*) from public.applied_migrations where filename = '20261210000100_scheduled_jobs.sql') = 1, 'SJ-7f the migration logs itself');

  -- ===================================================================================================================
  -- 8. The staff queue flags a claim whose window has passed, instead of expiring it
  -- ===================================================================================================================
  v := t.staff(t.id('uAdmin'), format('(select claim_overdue from public.staff_payment_queue() where payment_id = %L)', t.id('payE3')));
  perform t.ok(v = 'true', 'SJ-8a a claimed payment past its window is flagged overdue (' || v || ')');
  v := t.staff(t.id('uAdmin'), format('(select claim_overdue from public.staff_payment_queue() where payment_id = %L)', t.id('payE2')));
  perform t.ok(v = 'false', 'SJ-8b a pending payment inside its window is not');

  raise notice 'ALL SCHEDULED JOB TESTS PASSED';
end $$;

rollback;
