-- Payments and staff access tests (patch 0009). One transaction, rolled back at the end.
\set ON_ERROR_STOP on
begin;

create schema t;
create function t.id(n text) returns uuid language sql immutable as $$ select md5(n)::uuid $$;
create function t.claims(uid uuid, aal text) returns text language sql as
  $$ select json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal, 'session_id', uid)::text $$;
create function t.ok(cond boolean, msg text) returns void language plpgsql as
  $$ begin if cond is not true then raise exception 'FAIL: %', msg; end if; raise notice 'PASS %', msg; end $$;

-- Runs a statement as a database role with a given sign-in and assurance level. Returns 'ok' or the error message.
-- The proof the server would send for a session (here the session id is the sign-in id), for the five-minute bucket
-- p_back buckets ago. The key is the test key that the fixtures put in server_secrets.
create function t.proof(p_session uuid, p_back int) returns text language plpgsql as $$
begin
  return encode(extensions.hmac(p_session::text || ':' || (floor(extract(epoch from now()) / 300)::bigint - p_back),
                                'test-staff-proof-key-0123456789abcdef', 'sha256'), 'hex');
end $$;
create function t.call(r text, uid uuid, aal text, q text) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claims', case when uid is null then '' else t.claims(uid, aal) end, true);
  perform set_config('request.headers', case when uid is null then '' else json_build_object('x-staff-proof', t.proof(uid, 0))::text end, true);
  if r is not null then execute format('set local role %I', r); end if;
  execute q;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.headers', '', true);
  return 'ok';
exception when others then
  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.headers', '', true);
  return sqlerrm;
end $$;
-- Runs a query that returns one value as that role and returns it as text (or the error message).
create function t.val(r text, uid uuid, aal text, q text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims', case when uid is null then '' else t.claims(uid, aal) end, true);
  perform set_config('request.headers', case when uid is null then '' else json_build_object('x-staff-proof', t.proof(uid, 0))::text end, true);
  execute format('set local role %I', r);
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
  (t.id('sOp1'),   'op1@staff.test',   'Operator One', 'operator'),
  (t.id('sOp2'),   'op2@staff.test',   'Operator Two', 'operator'),
  (t.id('sRev'),   'rev@staff.test',   'Reviewer', 'reviewer');

-- Patch 0013: an operator must be assigned to a door. These fixtures serve both doors, as the migration does for staff registered earlier.
insert into public.staff_assignments (staff_id, role, door)
select s.id, s.role, d.door from public.staff_users s cross join (values (1::smallint), (2::smallint)) d(door)
 where s.role in ('operator', 'reviewer') on conflict do nothing;
insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data) values
  (t.id('uAdmin'), 'admin@staff.test', now(), '{"provider":"google"}'),
  (t.id('uOp1'),   'op1@staff.test',   now(), '{"provider":"google"}'),
  (t.id('uOp2'),   'op2@staff.test',   now(), '{"provider":"google"}'),
  (t.id('uRev'),   'rev@staff.test',   now(), '{"provider":"google"}'),
  (t.id('uA'),     'a@cust.test',      now(), '{"provider":"google"}'),
  (t.id('uB'),     'b@cust.test',      now(), '{"provider":"google"}');
-- A live staff session for every staff member. In these tests the session id is the sign-in id.
insert into public.staff_sessions (session_id, staff_id) select s.auth_user_id, s.id from public.staff_users s where s.auth_user_id is not null;
insert into public.server_secrets (name, value) values ('staff_proof_key', 'test-staff-proof-key-0123456789abcdef') on conflict (name) do update set value = excluded.value;

create function pg_temp.cust(n text) returns uuid language sql as
  $$ select customer_id from public.customer_identities where auth_user_id = t.id(n) $$;

insert into public.tickets (id, ticket_type, customer_id, status, current_stage, assignee_id) values
  (t.id('tkA'), 'enquiry', pg_temp.cust('uA'), 'awaiting_payment', 'payment', t.id('sOp1')),
  (t.id('tkB'), 'enquiry', pg_temp.cust('uB'), 'awaiting_payment', 'payment', t.id('sOp2')),
  (t.id('tkU'), 'enquiry', pg_temp.cust('uA'), 'awaiting_payment', 'payment', null),
  (t.id('tkO'), 'enquiry', pg_temp.cust('uA'), 'awaiting_payment', 'payment', t.id('sOp1')),
  (t.id('tkS'), 'enquiry', pg_temp.cust('uA'), 'awaiting_payment', 'payment', t.id('sOp1')),
  (t.id('tkE'), 'enquiry', pg_temp.cust('uA'), 'expired', 'payment', t.id('sOp1')),
  (t.id('tkP'), 'enquiry', pg_temp.cust('uA'), 'in_progress', 'paid', t.id('sOp1'));
update public.tickets set close_reason = 'unpaid_expiry', purge_due_at = now() + interval '3 days' where id = t.id('tkE');

insert into public.payments (id, ticket_id, payment_method_id, amount_expected_minor, status, expires_at)
  select pid, tid, m.id, amt, st, now() + interval '3 days'
    from public.payment_methods m,
         (values (t.id('payA'), t.id('tkA'), 500000::bigint, 'pending'),
                 (t.id('payB'), t.id('tkB'), 500000::bigint, 'pending'),
                 (t.id('payU'), t.id('tkU'), 300000::bigint, 'pending'),
                 (t.id('payO'), t.id('tkO'), 400000::bigint, 'pending'),
                 (t.id('payS'), t.id('tkS'), 600000::bigint, 'pending'),
                 (t.id('payE'), t.id('tkE'), 250000::bigint, 'expired')) v(pid, tid, amt, st)
   where m.code = 'bank_transfer';
insert into public.payments (id, ticket_id, payment_method_id, amount_expected_minor, status, amount_received_minor, confirmed_at)
  select t.id('payP'), t.id('tkP'), id, 100000, 'paid', 100000, now() from public.payment_methods where code = 'bank_transfer';

do $$
declare
  r text; n int; n2 int; v text; q text;
  credit_a uuid; credit_u uuid; credit_o uuid; credit_s uuid; credit_old uuid; credit_x uuid;
  a_ref constant text := (select reference from public.payments where id = t.id('payA'));
begin
  -- ===================================================================================================================
  -- 1. The customer's "I have paid" step
  -- ===================================================================================================================
  select out_status into v from public.claim_payment(pg_temp.cust('uA'), a_ref, '  Ada Obi  ', 500000, now() - interval '1 hour');
  if v <> 'awaiting_confirmation' then raise exception 'FAIL: claim did not move the payment to awaiting confirmation: %', v; end if;
  select count(*) into n from public.payments where id = t.id('payA') and status = 'awaiting_confirmation' and sender_name = 'Ada Obi'
     and amount_claimed_minor = 500000 and claimed_paid_at is not null;
  if n <> 1 then raise exception 'FAIL: the claim was not stored as given (name trimmed)'; end if;
  select count(*) into n from public.ticket_events where ticket_id = t.id('tkA') and event_type = 'payment_claimed' and visible_to_customer and actor_type = 'customer'
     and payload::text not like '%Ada%';
  if n <> 1 then raise exception 'FAIL: the claim event is missing or carries the sender name'; end if;
  select count(*) into n from public.audit_log where action = 'claim payment' and entity_id = t.id('payA') and actor_type = 'customer';
  if n <> 1 then raise exception 'FAIL: the claim is not audited'; end if;
  raise notice 'PASS PAY-a a customer can claim a payment, the claim is stored, evented without the name, and audited';

  select out_status into v from public.claim_payment(pg_temp.cust('uA'), a_ref, 'Ada Obi', 480000, now() - interval '30 minutes');
  select count(*) into n from public.payments where id = t.id('payA') and amount_claimed_minor = 480000 and status = 'awaiting_confirmation';
  if n <> 1 then raise exception 'FAIL: a claim should be correctable until an operator looks at it'; end if;
  raise notice 'PASS PAY-b a claim can be corrected while it awaits confirmation';
  perform public.claim_payment(pg_temp.cust('uA'), a_ref, 'Ada Obi', 500000, now() - interval '1 hour');

  -- Bad claims, each with its code, none changing anything.
  for q, r in
    select * from (values
      (format('select * from public.claim_payment(%L, %L, %L, 100, now())', pg_temp.cust('uB'), a_ref, 'Ada Obi'), 'claim_payment: payment_not_found'),
      (format('select * from public.claim_payment(%L, %L, %L, 100, now())', pg_temp.cust('uA'), 'PAY-NOSUCH99', 'Ada Obi'), 'claim_payment: payment_not_found'),
      (format('select * from public.claim_payment(%L, %L, %L, 100, now())', null, a_ref, 'Ada Obi'), 'claim_payment: customer_not_found'),
      (format('select * from public.claim_payment(%L, %L, %L, 100, now())', pg_temp.cust('uA'), a_ref, 'A'), 'claim_payment: invalid_sender_name'),
      (format('select * from public.claim_payment(%L, %L, %L, 100, now())', pg_temp.cust('uA'), a_ref, repeat('x', 121)), 'claim_payment: invalid_sender_name'),
      (format('select * from public.claim_payment(%L, %L, %L, 0, now())', pg_temp.cust('uA'), a_ref, 'Ada Obi'), 'claim_payment: invalid_amount'),
      (format('select * from public.claim_payment(%L, %L, %L, -5, now())', pg_temp.cust('uA'), a_ref, 'Ada Obi'), 'claim_payment: invalid_amount'),
      (format('select * from public.claim_payment(%L, %L, %L, 100, now() + interval ''2 hours'')', pg_temp.cust('uA'), a_ref, 'Ada Obi'), 'claim_payment: invalid_time'),
      (format('select * from public.claim_payment(%L, %L, %L, 100, now() - interval ''31 days'')', pg_temp.cust('uA'), a_ref, 'Ada Obi'), 'claim_payment: invalid_time'),
      (format('select * from public.claim_payment(%L, %L, %L, 100, null)', pg_temp.cust('uA'), a_ref, 'Ada Obi'), 'claim_payment: invalid_time'),
      (format('select * from public.claim_payment(%L, (select reference from public.payments where id = %L), %L, 100, now())', pg_temp.cust('uA'), t.id('payP'), 'Ada Obi'), 'claim_payment: not_claimable'),
      (format('select * from public.claim_payment(%L, (select reference from public.payments where id = %L), %L, 100, now())', pg_temp.cust('uA'), t.id('payE'), 'Ada Obi'), 'claim_payment: not_claimable')
    ) x(q, r)
  loop
    v := t.call(null, null, null, q);
    if v is distinct from r then raise exception 'FAIL: expected % but got % for %', r, v, q; end if;
  end loop;
  select count(*) into n from public.payments where id = t.id('payA') and amount_claimed_minor = 500000 and sender_name = 'Ada Obi';
  if n <> 1 then raise exception 'FAIL: a rejected claim changed the payment'; end if;
  raise notice 'PASS PAY-c twelve bad claims (foreign, unknown, name, amount, time, already paid, expired) are each rejected with a code and change nothing';

  -- The claim is for the server layer only.
  v := t.call('authenticated', t.id('uA'), 'aal1', format('select * from public.claim_payment(%L, %L, %L, 100, now())', pg_temp.cust('uA'), a_ref, 'Ada Obi'));
  if v not like '%permission denied%' then raise exception 'FAIL: a signed-in customer must not call claim_payment directly: %', v; end if;
  v := t.call('anon', null, null, format('select * from public.claim_payment(%L, %L, %L, 100, now())', pg_temp.cust('uA'), a_ref, 'Ada Obi'));
  if v not like '%permission denied%' then raise exception 'FAIL: a visitor must not call claim_payment: %', v; end if;
  raise notice 'PASS PAY-d only the server layer can call claim_payment';

  -- ===================================================================================================================
  -- 2. Who may use the staff money functions
  -- ===================================================================================================================
  for q, r in
    select * from (values
      ('select public.record_bank_credit(now(), 100, ''x'', null, null)', 'authenticated'),
      ('select * from public.staff_payment_queue()', 'authenticated'),
      ('select * from public.staff_unmatched_credits()', 'authenticated'),
      ('select * from public.staff_reconciliation(current_date - 1, current_date)', 'authenticated')
    ) x(q, r)
  loop
    -- a customer, staff without the second step, and a reviewer are all refused with the same message
    if t.call('authenticated', t.id('uA'), 'aal2', q) <> 'payments: not_allowed'
       or t.call('authenticated', t.id('uOp1'), 'aal1', q) <> 'payments: not_allowed'
       or t.call('authenticated', t.id('uRev'), 'aal2', q) <> 'payments: not_allowed' then
      raise exception 'FAIL: a customer, an unverified operator or a reviewer reached %', q;
    end if;
    if t.call('anon', null, null, q) not like '%permission denied%' then raise exception 'FAIL: a visitor reached %', q; end if;
  end loop;
  if t.call('authenticated', t.id('uA'), 'aal2', format('select * from public.confirm_payment(%L, %L)', t.id('payA'), gen_random_uuid())) <> 'payments: not_allowed'
     or t.call('authenticated', t.id('uOp1'), 'aal1', format('select * from public.confirm_payment(%L, %L)', t.id('payA'), gen_random_uuid())) <> 'payments: not_allowed'
     or t.call('authenticated', t.id('uOp1'), 'aal1', format('select public.reopen_payment(%L, %L)', t.id('payE'), 'customer paid late')) <> 'payments: not_allowed' then
    raise exception 'FAIL: confirm or reopen was reachable without staff status and the second step';
  end if;
  raise notice 'PASS PAY-e customers, staff without two-step verification, reviewers and visitors cannot use any staff money function';

  -- No back door: staff cannot write payments or credits directly.
  v := t.call('authenticated', t.id('uOp1'), 'aal2', format('update public.payments set status = ''paid'' where id = %L', t.id('payA')));
  if v not like '%permission denied%' then raise exception 'FAIL: staff updated a payment directly: %', v; end if;
  v := t.call('authenticated', t.id('uAdmin'), 'aal2', 'insert into public.bank_credits (credited_at, amount_minor) values (now(), 5)');
  if v not like '%permission denied%' then raise exception 'FAIL: staff inserted a bank credit directly: %', v; end if;
  raise notice 'PASS PAY-f staff cannot change payments or bank credits except through the functions';

  -- ===================================================================================================================
  -- 3. Recording credits
  -- ===================================================================================================================
  credit_a := (t.val('authenticated', t.id('uOp1'), 'aal2', 'public.record_bank_credit(now(), 500000, ''ADA OBI'', ''TRF from ADA OBI'', ''BNK-001'')'))::uuid;
  credit_u := (t.val('authenticated', t.id('uOp1'), 'aal2', 'public.record_bank_credit(now(), 300000, ''Someone'', null, ''BNK-002'')'))::uuid;
  credit_o := (t.val('authenticated', t.id('uAdmin'), 'aal2', 'public.record_bank_credit(now(), 450000, ''Over Payer'', null, ''BNK-003'')'))::uuid;
  credit_s := (t.val('authenticated', t.id('uOp1'), 'aal2', 'public.record_bank_credit(now(), 550000, ''Under Payer'', null, ''BNK-004'')'))::uuid;
  credit_old := (t.val('authenticated', t.id('uOp1'), 'aal2', 'public.record_bank_credit(now() - interval ''2 days'', 500000, ''Old'', null, ''BNK-005'')'))::uuid;
  credit_x := (t.val('authenticated', t.id('uOp1'), 'aal2', 'public.record_bank_credit(now(), 250000, null, null, null)'))::uuid;
  select count(*) into n from public.bank_credits where recorded_by in (t.id('sOp1'), t.id('sAdmin'));
  if n <> 6 then raise exception 'FAIL: credits should record the staff member, found %', n; end if;
  select count(*) into n from public.audit_log where action = 'record bank credit' and actor_type = 'staff';
  if n <> 6 then raise exception 'FAIL: credit recording is not audited'; end if;
  for q, r in
    select * from (values
      ('select public.record_bank_credit(now(), 500000, ''x'', null, ''BNK-001'')', 'record_bank_credit: duplicate_bank_reference'),
      ('select public.record_bank_credit(now(), 0, ''x'', null, null)', 'record_bank_credit: invalid_amount'),
      ('select public.record_bank_credit(now(), 1000000000000, ''x'', null, null)', 'record_bank_credit: invalid_amount'),
      ('select public.record_bank_credit(now() + interval ''3 days'', 100, ''x'', null, null)', 'record_bank_credit: invalid_time'),
      ('select public.record_bank_credit(null, 100, ''x'', null, null)', 'record_bank_credit: invalid_time'),
      ('select public.record_bank_credit(now() - interval ''500 days'', 100, ''x'', null, null)', 'record_bank_credit: invalid_time'),
      ('select public.record_bank_credit(now(), 100, repeat(''x'', 121), null, null)', 'record_bank_credit: invalid_sender_name'),
      ('select public.record_bank_credit(now(), 100, ''x'', repeat(''x'', 301), null)', 'record_bank_credit: invalid_narration'),
      ('select public.record_bank_credit(now(), 100, ''x'', null, repeat(''x'', 81))', 'record_bank_credit: invalid_bank_reference')
    ) x(q, r)
  loop
    v := t.call('authenticated', t.id('uOp1'), 'aal2', q);
    if v is distinct from r then raise exception 'FAIL: expected % but got % for %', r, v, q; end if;
  end loop;
  select count(*) into n from public.bank_credits;
  if n <> 6 then raise exception 'FAIL: a rejected credit was stored'; end if;
  raise notice 'PASS PAY-g credits are recorded with the staff member and audited; nine bad credits (including a repeated bank reference) are rejected';

  -- ===================================================================================================================
  -- 4. Confirming payments
  -- ===================================================================================================================
  v := t.val('authenticated', t.id('uOp1'), 'aal2', format('(select out_status from public.confirm_payment(%L, %L))', t.id('payA'), credit_a));
  if v <> 'paid' then raise exception 'FAIL: an exact credit should give paid, got %', v; end if;
  select count(*) into n from public.payments where id = t.id('payA') and status = 'paid' and amount_received_minor = 500000 and bank_credit_id = credit_a
     and confirmed_by = t.id('sOp1') and confirmed_at is not null;
  if n <> 1 then raise exception 'FAIL: the confirmation did not record the operator, time, amount and credit'; end if;
  select count(*) into n from public.tickets where id = t.id('tkA') and status = 'in_progress' and current_stage = 'paid';
  if n <> 1 then raise exception 'FAIL: work should begin once payment is confirmed'; end if;
  select count(*) into n from public.ticket_events where ticket_id = t.id('tkA') and event_type = 'payment_confirmed' and visible_to_customer and actor_id = t.id('sOp1');
  if n <> 1 then raise exception 'FAIL: the confirmation event is missing'; end if;
  select count(*) into n from public.audit_log where action = 'confirm payment' and entity_id = t.id('payA') and actor_id = t.id('sOp1');
  if n <> 1 then raise exception 'FAIL: the confirmation is not audited with the operator'; end if;
  raise notice 'PASS PAY-h an exact credit confirms the payment, records who and when, starts work and is audited';

  -- An unassigned ticket: any operator may confirm it, and the confirming operator takes it.
  v := t.val('authenticated', t.id('uOp2'), 'aal2', format('(select out_status from public.confirm_payment(%L, %L))', t.id('payU'), credit_u));
  select count(*) into n from public.tickets where id = t.id('tkU') and assignee_id = t.id('sOp2') and status = 'in_progress';
  if v <> 'paid' or n <> 1 then raise exception 'FAIL: an operator should be able to confirm and take an unassigned ticket'; end if;
  raise notice 'PASS PAY-i an unassigned ticket can be confirmed by any operator, who then holds it';

  v := t.val('authenticated', t.id('uAdmin'), 'aal2', format('(select out_status from public.confirm_payment(%L, %L))', t.id('payO'), credit_o));
  select count(*) into n from public.tickets where id = t.id('tkO') and status = 'in_progress';
  if v <> 'overpaid' or n <> 1 then raise exception 'FAIL: an overpayment should be recorded and work should start: %', v; end if;
  v := t.val('authenticated', t.id('uOp1'), 'aal2', format('(select out_status from public.confirm_payment(%L, %L))', t.id('payS'), credit_s));
  select count(*) into n from public.tickets where id = t.id('tkS') and status = 'awaiting_payment' and current_stage = 'payment';
  select count(*) into n2 from public.ticket_events where ticket_id = t.id('tkS') and event_type = 'payment_underpaid' and visible_to_customer;
  if v <> 'underpaid' or n <> 1 or n2 <> 1 then raise exception 'FAIL: an underpayment must not start work and must be told to the customer: %', v; end if;
  raise notice 'PASS PAY-j an overpayment starts work; an underpayment is recorded and the ticket keeps waiting for payment';

  -- One credit, one payment.
  for q, r in
    select * from (values
      (format('select * from public.confirm_payment(%L, %L)', t.id('payB'), credit_a), 'confirm_payment: credit_already_used'),
      (format('select * from public.confirm_payment(%L, %L)', t.id('payB'), credit_old), 'confirm_payment: credit_before_request'),
      (format('select * from public.confirm_payment(%L, %L)', t.id('payB'), gen_random_uuid()), 'confirm_payment: credit_not_found'),
      (format('select * from public.confirm_payment(%L, %L)', gen_random_uuid(), credit_x), 'confirm_payment: payment_not_found'),
      (format('select * from public.confirm_payment(%L, %L)', t.id('payA'), credit_x), 'confirm_payment: not_confirmable'),
      (format('select * from public.confirm_payment(%L, %L)', t.id('payS'), credit_x), 'confirm_payment: not_confirmable'),
      (format('select * from public.confirm_payment(%L, %L)', t.id('payE'), credit_x), 'confirm_payment: not_confirmable')
    ) x(q, r)
  loop
    v := t.call('authenticated', t.id('uAdmin'), 'aal2', q);
    if v is distinct from r then raise exception 'FAIL: expected % but got % for %', r, v, q; end if;
  end loop;
  select count(*) into n from public.payments where bank_credit_id = credit_a;
  if n <> 1 then raise exception 'FAIL: one credit matched more than one payment'; end if;
  -- the unique key is a second lock behind the function
  v := t.call(null, null, null, format('update public.payments set bank_credit_id = %L where id = %L', credit_a, t.id('payB')));
  if v not like '%duplicate key%' then raise exception 'FAIL: the database allowed one credit to match two payments: %', v; end if;
  raise notice 'PASS PAY-k a credit cannot match two payments, an old credit cannot match a newer request, and paid or expired payments cannot be confirmed again';

  -- Operators confirm only their own tickets (or unassigned ones); admins confirm any.
  v := t.call('authenticated', t.id('uOp1'), 'aal2', format('select * from public.confirm_payment(%L, %L)', t.id('payB'), credit_x));
  if v <> 'confirm_payment: not_your_ticket' then raise exception 'FAIL: an operator confirmed another operator''s ticket: %', v; end if;
  v := t.call('authenticated', t.id('uAdmin'), 'aal2', format('select * from public.confirm_payment(%L, %L)', t.id('payB'), credit_x));
  select count(*) into n from public.payments where id = t.id('payB') and status = 'underpaid';
  if v <> 'ok' or n <> 1 then raise exception 'FAIL: an admin should confirm any ticket (a 250000 credit against 500000 is underpaid): %', v; end if;
  raise notice 'PASS PAY-l operators confirm only their own tickets, an admin can confirm any';

  -- ===================================================================================================================
  -- 5. Reopening an expired payment
  -- ===================================================================================================================
  for q, r in
    select * from (values
      (format('select public.reopen_payment(%L, %L)', t.id('payE'), 'no'), 'reopen_payment: invalid_reason'),
      (format('select public.reopen_payment(%L, %L)', t.id('payE'), repeat('x', 301)), 'reopen_payment: invalid_reason'),
      (format('select public.reopen_payment(%L, null)', t.id('payE')), 'reopen_payment: invalid_reason'),
      (format('select public.reopen_payment(%L, %L)', t.id('payP'), 'customer says paid'), 'reopen_payment: not_expired'),
      (format('select public.reopen_payment(%L, %L)', gen_random_uuid(), 'customer says paid'), 'reopen_payment: payment_not_found')
    ) x(q, r)
  loop
    v := t.call('authenticated', t.id('uOp1'), 'aal2', q);
    if v is distinct from r then raise exception 'FAIL: expected % but got % for %', r, v, q; end if;
  end loop;
  -- an expired payment shows in the queue, so an operator can find it to reopen it
  v := t.val('authenticated', t.id('uOp2'), 'aal2', format('(select count(*) from public.staff_payment_queue() where payment_id = %L and status = ''expired'')', t.id('payE')));
  if v <> '1' then raise exception 'FAIL: an expired payment should be in the queue so it can be reopened: %', v; end if;
  v := t.call('authenticated', t.id('uOp2'), 'aal2', format('select public.reopen_payment(%L, %L)', t.id('payE'), 'customer paid late, bank shows it'));
  if v <> 'reopen_payment: not_your_ticket' then raise exception 'FAIL: another operator reopened this ticket: %', v; end if;
  v := t.call('authenticated', t.id('uOp1'), 'aal2', format('select public.reopen_payment(%L, %L)', t.id('payE'), 'customer paid late, bank shows it'));
  if v <> 'ok' then raise exception 'FAIL: reopening failed: %', v; end if;
  select count(*) into n from public.payments where id = t.id('payE') and status = 'pending' and reopened_by = t.id('sOp1')
     and reopen_reason = 'customer paid late, bank shows it' and expires_at between now() + interval '71 hours' and now() + interval '73 hours';
  if n <> 1 then raise exception 'FAIL: the payment was not reopened with a fresh 72 hour window and the reason'; end if;
  select count(*) into n from public.tickets where id = t.id('tkE') and status = 'awaiting_payment' and close_reason is null and purge_due_at is null;
  if n <> 1 then raise exception 'FAIL: the expired ticket should return to awaiting payment and lose its purge date'; end if;
  select count(*) into n from public.audit_log where action = 'reopen payment' and entity_id = t.id('payE') and detail ->> 'reason' = 'customer paid late, bank shows it';
  if n <> 1 then raise exception 'FAIL: the reason is not in the audit log'; end if;
  select count(*) into n from public.ticket_events where ticket_id = t.id('tkE') and event_type = 'payment_reopened' and visible_to_customer and payload::text not like '%late%';
  if n <> 1 then raise exception 'FAIL: the customer event must exist and must not carry the internal reason'; end if;
  raise notice 'PASS PAY-m an expired payment is reopened only with a reason, by the right operator, restoring the ticket and auditing the reason';

end $$;

-- ===========================================================================
-- 6. The staff reads (run as a staff member, so outside the block above)
-- ===========================================================================
do $$
declare v text; n int; credit_new uuid; lagos_today date := (now() at time zone 'Africa/Lagos')::date;
begin
  perform set_config('request.jwt.claims', t.claims(t.id('uOp2'), 'aal2'), true);
  perform set_config('request.headers', json_build_object('x-staff-proof', t.proof(t.id('uOp2'), 0))::text, true);
  set local role authenticated;

  select count(*) into n from public.staff_payment_queue();
  -- open: payB is underpaid (stays), payS underpaid, payE pending again; payU/payA/payO paid or overpaid are not queued
  if n <> 3 then reset role; raise exception 'FAIL: the queue should hold 3 payments (2 underpaid, 1 reopened), found %', n; end if;
  select count(*) into n from public.staff_payment_queue() where payment_reference is not null and ticket_reference like 'DH-%';
  if n <> 3 then reset role; raise exception 'FAIL: queue rows must carry the references'; end if;

  select count(*) into n from public.staff_unmatched_credits();
  -- credits: a (used), u (used), o (used), s (used), old (unused), x (used for payB) => 1 unmatched
  if n <> 1 then reset role; raise exception 'FAIL: exactly the old credit should be unmatched, found %', n; end if;

  select count(*) into n from public.staff_reconciliation(lagos_today - 1, lagos_today + 1) where kind = 'confirmed';
  if n <> 6 then reset role; raise exception 'FAIL: six payments were confirmed today (a, u, o, s, b and the fixture), found %', n; end if;
  select count(*) into n from public.staff_reconciliation(lagos_today - 1, lagos_today + 1) where kind = 'confirmed' and credit_id is not null and confirmed_by_name is not null;
  if n <> 5 then reset role; raise exception 'FAIL: the five confirmed payments with a credit must show it and who confirmed them, found %', n; end if;
  select count(*) into n from public.staff_reconciliation(lagos_today - 1, lagos_today + 1) where kind = 'open';
  if n <> 1 then reset role; raise exception 'FAIL: one payment is still pending (the reopened one), found %', n; end if;
  -- the old credit was recorded as 2 days ago: outside a one day window, inside a wider one
  select count(*) into n from public.staff_reconciliation(lagos_today - 1, lagos_today + 1) where kind = 'unmatched_credit';
  if n <> 0 then reset role; raise exception 'FAIL: the old credit is outside the window'; end if;
  select count(*) into n from public.staff_reconciliation(lagos_today - 3, lagos_today + 1) where kind = 'unmatched_credit';
  if n <> 1 then reset role; raise exception 'FAIL: the old credit should appear in a wider window'; end if;
  reset role;
  perform set_config('request.jwt.claims', '', true);

  v := t.call('authenticated', t.id('uOp2'), 'aal2', 'select * from public.staff_reconciliation(current_date, current_date - 1)');
  if v <> 'reconciliation: invalid_range' then raise exception 'FAIL: a backwards range must be refused: %', v; end if;
  v := t.call('authenticated', t.id('uOp2'), 'aal2', 'select * from public.staff_reconciliation(current_date - 200, current_date)');
  if v <> 'reconciliation: invalid_range' then raise exception 'FAIL: a range over 92 days must be refused: %', v; end if;
  raise notice 'PASS PAY-n the queue, the unmatched credits and the reconciliation return the right rows and refuse bad ranges';

  -- A customer's own payment stays readable to them, and others'  stay hidden (existing rule, checked again with the new column).
  perform set_config('request.jwt.claims', t.claims(t.id('uB'), 'aal1'), true);
  set local role authenticated;
  select count(*) into n from public.payments;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  if n <> 1 then raise exception 'FAIL: customer B should see exactly their own payment, saw %', n; end if;
  raise notice 'PASS PAY-o customers still see only their own payments';
end $$;

rollback;
\echo ALL PAYMENT AND STAFF TESTS PASSED
