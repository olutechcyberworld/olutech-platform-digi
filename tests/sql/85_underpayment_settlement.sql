-- Underpayment settlement tests (patch 0011). One transaction, rolled back at the end.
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
  (t.id('tkU'), 'enquiry', pg_temp.cust('uA'), 'awaiting_payment', 'payment', t.id('sOp1')),
  (t.id('tkR'), 'enquiry', pg_temp.cust('uA'), 'awaiting_payment', 'payment', t.id('sOp1')),
  (t.id('tkO'), 'enquiry', pg_temp.cust('uA'), 'awaiting_payment', 'payment', t.id('sOp1')),
  (t.id('tkX'), 'enquiry', pg_temp.cust('uA'), 'awaiting_payment', 'payment', t.id('sOp2')),
  (t.id('tkP'), 'enquiry', pg_temp.cust('uA'), 'awaiting_payment', 'payment', t.id('sOp1')),
  (t.id('tkG'), 'enquiry', pg_temp.cust('uA'), 'awaiting_payment', 'payment', t.id('sOp1')),
  (t.id('tkB'), 'enquiry', pg_temp.cust('uB'), 'awaiting_payment', 'payment', t.id('sOp1'));

insert into public.payments (id, ticket_id, payment_method_id, amount_expected_minor, status, expires_at)
  select pid, tid, m.id, amt, 'pending', now() + interval '3 days'
    from public.payment_methods m,
         (values (t.id('payU'), t.id('tkU'), 500000::bigint),
                 (t.id('payR'), t.id('tkR'), 400000::bigint),
                 (t.id('payO'), t.id('tkO'), 300000::bigint),
                 (t.id('payP'), t.id('tkP'), 200000::bigint),
                 (t.id('payG'), t.id('tkG'), 450000::bigint),
                 (t.id('payB'), t.id('tkB'), 350000::bigint)) v(pid, tid, amt)
   where m.code = 'bank_transfer';
-- An underpayment on another operator's ticket, set up directly (as the earlier tests do).
insert into public.payments (id, ticket_id, payment_method_id, amount_expected_minor, status, amount_received_minor, confirmed_at, settle_by)
  select t.id('payX'), t.id('tkX'), id, 500000, 'underpaid', 100000, now(), now() + interval '3 days'
    from public.payment_methods where code = 'bank_transfer';

do $$
declare
  r text; n int; v text; q text; d timestamptz; ref text;
  cr_u1 uuid; cr_u2 uuid; cr_u3 uuid; cr_r uuid; cr_o1 uuid; cr_o2 uuid; cr_g uuid; cr_old uuid; cr_x uuid; cr_p uuid; cr_b uuid; cr_spare uuid;
  rf uuid; rf2 uuid; sealed bytea := decode(repeat('ab', 40), 'hex');
  u_ref constant text := (select reference from public.payments where id = t.id('payU'));
  tk_u constant text := (select reference from public.tickets where id = t.id('tkU'));
  tk_r constant text := (select reference from public.tickets where id = t.id('tkR'));
  tk_g constant text := (select reference from public.tickets where id = t.id('tkG'));
  tk_b constant text := (select reference from public.tickets where id = t.id('tkB'));
  tk_p constant text := (select reference from public.tickets where id = t.id('tkP'));
  r_ref constant text := (select reference from public.payments where id = t.id('payR'));
  g_ref constant text := (select reference from public.payments where id = t.id('payG'));
begin
  -- ===================================================================================================================
  -- 1. The settings, and an underpayment starts the settle-by clock
  -- ===================================================================================================================
  select count(*) into n from public.app_settings where (key = 'underpaid_settle_days' and value = '3'::jsonb) or (key = 'refund_purge_hours' and value = '24'::jsonb);
  if n <> 2 then raise exception 'FAIL: the two settlement settings are missing or have the wrong defaults'; end if;

  cr_u1 := (t.val('authenticated', t.id('uOp1'), 'aal2', 'public.record_bank_credit(now(), 300000, ''Part Payer'', null, ''S-001'')'))::uuid;
  cr_u2 := (t.val('authenticated', t.id('uOp1'), 'aal2', 'public.record_bank_credit(now(), 100000, ''Part Payer'', null, ''S-002'')'))::uuid;
  cr_u3 := (t.val('authenticated', t.id('uOp1'), 'aal2', 'public.record_bank_credit(now(), 100000, ''Part Payer'', null, ''S-003'')'))::uuid;
  cr_r  := (t.val('authenticated', t.id('uOp1'), 'aal2', 'public.record_bank_credit(now(), 250000, ''Refund Payer'', null, ''S-004'')'))::uuid;
  cr_o1 := (t.val('authenticated', t.id('uOp1'), 'aal2', 'public.record_bank_credit(now(), 100000, ''Over Payer'', null, ''S-005'')'))::uuid;
  cr_o2 := (t.val('authenticated', t.id('uOp1'), 'aal2', 'public.record_bank_credit(now(), 250000, ''Over Payer'', null, ''S-006'')'))::uuid;
  cr_g  := (t.val('authenticated', t.id('uOp1'), 'aal2', 'public.record_bank_credit(now(), 200000, ''Purge Payer'', null, ''S-007'')'))::uuid;
  cr_old := (t.val('authenticated', t.id('uOp1'), 'aal2', 'public.record_bank_credit(now() - interval ''2 days'', 100000, ''Old'', null, ''S-008'')'))::uuid;
  cr_x  := (t.val('authenticated', t.id('uOp1'), 'aal2', 'public.record_bank_credit(now(), 400000, ''Other'', null, ''S-009'')'))::uuid;
  cr_p  := (t.val('authenticated', t.id('uOp1'), 'aal2', 'public.record_bank_credit(now(), 50000, ''Pending'', null, ''S-010'')'))::uuid;
  cr_b  := (t.val('authenticated', t.id('uOp1'), 'aal2', 'public.record_bank_credit(now(), 150000, ''B Payer'', null, ''S-011'')'))::uuid;
  cr_spare := (t.val('authenticated', t.id('uOp1'), 'aal2', 'public.record_bank_credit(now(), 10000, ''Spare'', null, ''S-012'')'))::uuid;

  -- The customer says they paid the full amount; the bank shows less.
  perform public.claim_payment(pg_temp.cust('uA'), u_ref, 'Part Payer', 500000, now() - interval '1 hour');
  v := t.val('authenticated', t.id('uOp1'), 'aal2', format('(select out_status from public.confirm_payment(%L, %L))', t.id('payU'), cr_u1));
  if v <> 'underpaid' then raise exception 'FAIL: a short credit should give underpaid, got %', v; end if;
  select settle_by into d from public.payments where id = t.id('payU');
  if d is null or d < now() + interval '2 days 23 hours' or d > now() + interval '3 days 1 hour' then raise exception 'FAIL: settle_by should be about 3 days away, got %', d; end if;
  select count(*) into n from public.payments where id = t.id('payU') and topup_claimed_at is null and amount_received_minor = 300000;
  if n <> 1 then raise exception 'FAIL: an underpayment should not carry the old claim as a top-up claim'; end if;
  select count(*) into n from public.ticket_events where ticket_id = t.id('tkU') and event_type = 'payment_underpaid' and visible_to_customer
     and (payload ->> 'shortfall_minor')::bigint = 200000;
  if n <> 1 then raise exception 'FAIL: the underpaid event should carry the shortfall of 200000'; end if;
  select count(*) into n from public.tickets where id = t.id('tkU') and status = 'awaiting_payment';
  if n <> 1 then raise exception 'FAIL: an underpayment must not start work'; end if;
  raise notice 'PASS SET-a an underpayment sets a settle-by date three days ahead, records the shortfall in a customer-visible event and does not start work';

  -- The number of days is a setting, kept between 1 and 7.
  update public.app_settings set value = '5'::jsonb where key = 'underpaid_settle_days';
  perform t.val('authenticated', t.id('uOp1'), 'aal2', format('(select out_status from public.confirm_payment(%L, %L))', t.id('payP'), cr_p));
  select settle_by into d from public.payments where id = t.id('payP');
  if d < now() + interval '4 days 23 hours' or d > now() + interval '5 days 1 hour' then raise exception 'FAIL: the setting of 5 days was not used, got %', d; end if;
  update public.app_settings set value = '99'::jsonb where key = 'underpaid_settle_days';
  update public.payments set status = 'pending', amount_received_minor = null, confirmed_at = null, confirmed_by = null, bank_credit_id = null, settle_by = null where id = t.id('payP');
  perform t.val('authenticated', t.id('uOp1'), 'aal2', format('(select out_status from public.confirm_payment(%L, %L))', t.id('payP'), cr_p));
  select settle_by into d from public.payments where id = t.id('payP');
  if d > now() + interval '7 days 1 hour' then raise exception 'FAIL: the settle-by period must be capped at 7 days, got %', d; end if;
  update public.app_settings set value = '3'::jsonb where key = 'underpaid_settle_days';
  update public.payments set status = 'pending', amount_received_minor = null, confirmed_at = null, confirmed_by = null, bank_credit_id = null, settle_by = null where id = t.id('payP');
  raise notice 'PASS SET-b the settle-by period follows the setting and is capped at 7 days';

  -- ===================================================================================================================
  -- 2. The customer says they paid the difference
  -- ===================================================================================================================
  select out_status into v from public.claim_payment(pg_temp.cust('uA'), u_ref, 'Part Payer', 200000, now() - interval '5 minutes');
  if v <> 'underpaid' then raise exception 'FAIL: a top-up claim should leave the payment underpaid, got %', v; end if;
  select count(*) into n from public.payments where id = t.id('payU') and status = 'underpaid' and topup_claimed_at is not null and amount_claimed_minor = 200000;
  if n <> 1 then raise exception 'FAIL: the top-up claim was not recorded'; end if;
  select count(*) into n from public.ticket_events where ticket_id = t.id('tkU') and event_type = 'topup_claimed' and visible_to_customer and actor_type = 'customer'
     and payload::text not like '%Part Payer%';
  if n <> 1 then raise exception 'FAIL: the top-up claim event is missing or carries the sender name'; end if;
  select count(*) into n from public.audit_log where action = 'claim top-up' and entity_id = t.id('payU');
  if n <> 1 then raise exception 'FAIL: the top-up claim is not audited'; end if;
  v := t.call(null, null, null, format('select * from public.claim_payment(%L, %L, %L, 100, now())', pg_temp.cust('uB'), u_ref, 'Someone'));
  if v <> 'claim_payment: payment_not_found' then raise exception 'FAIL: another customer must not claim a top-up: %', v; end if;
  raise notice 'PASS SET-c a customer can claim the difference on an underpayment; it is evented without the name, audited, and not open to another customer';

  v := t.val('authenticated', t.id('uOp1'), 'aal2', format('(select count(*) from public.staff_payment_queue() where payment_reference = %L and status = ''underpaid'' and topup_claimed_at is not null and amount_received_minor = 300000 and settle_by is not null and refund_status is null)', u_ref));
  if v <> '1' then raise exception 'FAIL: the staff queue should show the underpaid payment with its top-up claim, received amount and settle-by date: %', v; end if;
  raise notice 'PASS SET-d the staff queue carries the amount received, the settle-by date and the top-up claim';
  -- ===================================================================================================================
  -- 3. Confirming a top-up
  -- ===================================================================================================================
  v := t.val('authenticated', t.id('uOp1'), 'aal2', format('(select out_status || '':'' || out_amount_received_minor from public.confirm_topup(%L, %L))', t.id('payU'), cr_u2));
  if v <> 'underpaid:400000' then raise exception 'FAIL: a part top-up should leave the payment underpaid with the total received, got %', v; end if;
  select count(*) into n from public.payments where id = t.id('payU') and status = 'underpaid' and amount_received_minor = 400000 and topup_claimed_at is null
     and settle_by is not null and bank_credit_id = cr_u1;
  if n <> 1 then raise exception 'FAIL: after a part top-up the payment should keep its first credit and settle-by date and clear the claim'; end if;
  select count(*) into n from public.payment_topups where payment_id = t.id('payU') and bank_credit_id = cr_u2 and amount_minor = 100000 and confirmed_by = t.id('sOp1');
  if n <> 1 then raise exception 'FAIL: the part top-up was not recorded with its credit and the staff member'; end if;
  select count(*) into n from public.tickets where id = t.id('tkU') and status = 'awaiting_payment';
  if n <> 1 then raise exception 'FAIL: a part top-up must not start work'; end if;
  select count(*) into n from public.ticket_events where ticket_id = t.id('tkU') and event_type = 'payment_topup_received' and visible_to_customer and (payload ->> 'shortfall_minor')::bigint = 100000;
  if n <> 1 then raise exception 'FAIL: the part top-up event should show a remaining shortfall of 100000'; end if;
  raise notice 'PASS SET-e a part top-up adds to the amount received, keeps the payment underpaid and the ticket waiting, and shows the remaining shortfall';

  v := t.val('authenticated', t.id('uOp1'), 'aal2', format('(select out_status || '':'' || out_amount_received_minor from public.confirm_topup(%L, %L))', t.id('payU'), cr_u3));
  if v <> 'paid:500000' then raise exception 'FAIL: a completing top-up should give paid, got %', v; end if;
  select count(*) into n from public.payments where id = t.id('payU') and status = 'paid' and amount_received_minor = 500000 and settle_by is null
     and confirmed_at is not null and confirmed_by = t.id('sOp1');
  if n <> 1 then raise exception 'FAIL: the completed payment should be paid with no settle-by date and a confirmation time'; end if;
  select count(*) into n from public.tickets where id = t.id('tkU') and status = 'in_progress' and current_stage = 'paid';
  if n <> 1 then raise exception 'FAIL: a completing top-up should start work'; end if;
  select count(*) into n from public.ticket_events where ticket_id = t.id('tkU') and event_type = 'payment_confirmed' and visible_to_customer and actor_type = 'staff';
  if n <> 1 then raise exception 'FAIL: the completing top-up should write a payment_confirmed event'; end if;
  select count(*) into n from public.audit_log where action = 'confirm top-up' and entity_id = t.id('payU');
  if n <> 2 then raise exception 'FAIL: both top-ups should be audited, found %', n; end if;
  raise notice 'PASS SET-f a completing top-up makes the payment paid, clears the settle-by date, starts work and is audited';

  -- A top-up that goes past the amount due gives overpaid, the same as a first credit would.
  perform public.claim_payment(pg_temp.cust('uA'), (select reference from public.payments where id = t.id('payO')), 'Over Payer', 300000, now() - interval '1 hour');
  perform t.val('authenticated', t.id('uOp1'), 'aal2', format('(select out_status from public.confirm_payment(%L, %L))', t.id('payO'), cr_o1));
  v := t.val('authenticated', t.id('uOp1'), 'aal2', format('(select out_status || '':'' || out_amount_received_minor from public.confirm_topup(%L, %L))', t.id('payO'), cr_o2));
  if v <> 'overpaid:350000' then raise exception 'FAIL: a top-up past the amount due should give overpaid, got %', v; end if;
  select count(*) into n from public.tickets where id = t.id('tkO') and status = 'in_progress';
  if n <> 1 then raise exception 'FAIL: an overpayment by top-up should start work'; end if;
  raise notice 'PASS SET-g a top-up past the amount due gives overpaid and starts work';

  -- ===================================================================================================================
  -- 4. What a top-up refuses, and who may confirm one
  -- ===================================================================================================================
  for q, r in
    select * from (values
      (format('select * from public.confirm_topup(%L, %L)', t.id('payP'), cr_spare), 'confirm_topup: not_underpaid'),
      (format('select * from public.confirm_topup(%L, %L)', t.id('payX'), cr_spare), 'confirm_topup: not_your_ticket'),
      (format('select * from public.confirm_topup(%L, %L)', gen_random_uuid(), cr_spare), 'confirm_topup: payment_not_found')
    ) x(q, r)
  loop
    v := t.call('authenticated', t.id('uOp1'), 'aal2', q);
    if v is distinct from r then raise exception 'FAIL: expected % but got % for %', r, v, q; end if;
  end loop;
  -- Admin may act on another operator's ticket. These refusals are for the credit itself.
  for q, r in
    select * from (values
      (format('select * from public.confirm_topup(%L, %L)', t.id('payX'), cr_u1), 'confirm_topup: credit_already_used'),
      (format('select * from public.confirm_topup(%L, %L)', t.id('payX'), cr_u2), 'confirm_topup: credit_already_used'),
      (format('select * from public.confirm_topup(%L, %L)', t.id('payX'), cr_old), 'confirm_topup: credit_before_request'),
      (format('select * from public.confirm_topup(%L, %L)', t.id('payX'), gen_random_uuid()), 'confirm_topup: credit_not_found')
    ) x(q, r)
  loop
    v := t.call('authenticated', t.id('uAdmin'), 'aal2', q);
    if v is distinct from r then raise exception 'FAIL: expected % but got % for %', r, v, q; end if;
  end loop;
  select count(*) into n from public.payments where id = t.id('payX') and amount_received_minor = 100000 and status = 'underpaid';
  if n <> 1 then raise exception 'FAIL: a refused top-up changed the payment'; end if;
  select count(*) into n from public.payment_topups;
  if n <> 3 then raise exception 'FAIL: a refused top-up was stored, found % top-ups', n; end if;
  raise notice 'PASS SET-h seven refusals (not underpaid, another operator, unknown payment, unknown credit, a credit used by a payment, a credit used by a top-up, a credit before the request) each give a code and change nothing';

  -- A credit used as a top-up can never confirm a payment either, and the database refuses the double use itself.
  v := t.call('authenticated', t.id('uOp1'), 'aal2', format('select * from public.confirm_payment(%L, %L)', t.id('payP'), cr_u2));
  if v <> 'confirm_payment: credit_already_used' then raise exception 'FAIL: a top-up credit must not confirm a payment: %', v; end if;
  v := t.call(null, null, null, format('insert into public.payment_topups (payment_id, bank_credit_id, amount_minor) values (%L, %L, 100000)', t.id('payX'), cr_u1));
  if v not like '%credit_single_use%' then raise exception 'FAIL: the database allowed a payment credit to back a top-up: %', v; end if;
  v := t.call(null, null, null, format('update public.payments set bank_credit_id = %L where id = %L', cr_u2, t.id('payX')));
  if v not like '%credit_single_use%' then raise exception 'FAIL: the database allowed a top-up credit to back a payment: %', v; end if;
  v := t.call(null, null, null, format('update public.payment_topups set amount_minor = 1 where bank_credit_id = %L', cr_u2));
  if v not like '%append-only%' then raise exception 'FAIL: a top-up could be edited: %', v; end if;
  v := t.call(null, null, null, format('delete from public.payment_topups where bank_credit_id = %L', cr_u2));
  if v not like '%append-only%' then raise exception 'FAIL: a top-up could be deleted: %', v; end if;
  raise notice 'PASS SET-i one credit backs one payment or one top-up, enforced in the functions and again in the database, and top-ups are append-only';

  -- Staff access.
  for q, r in
    select * from (values
      (format('select * from public.confirm_topup(%L, %L)', t.id('payX'), cr_x), 'confirm_topup'),
      (format('select * from public.staff_refund_queue()'), 'staff_refund_queue')
    ) x(q, r)
  loop
    if t.call('authenticated', t.id('uA'), 'aal2', q) not in ('payments: not_allowed', 'refunds: not_allowed')
       or t.call('authenticated', t.id('uOp1'), 'aal1', q) not in ('payments: not_allowed', 'refunds: not_allowed')
       or t.call('authenticated', t.id('uRev'), 'aal2', q) not in ('payments: not_allowed', 'refunds: not_allowed') then
      raise exception 'FAIL: a customer, an unverified operator or a reviewer reached %', r;
    end if;
    if t.call('anon', null, null, q) not like '%permission denied%' then raise exception 'FAIL: a visitor reached %', r; end if;
  end loop;
  v := t.call('authenticated', t.id('uOp1'), 'aal2', 'select * from public.payment_topups');
  if v not like '%permission denied%' then raise exception 'FAIL: staff read top-ups directly: %', v; end if;
  v := t.call('authenticated', t.id('uAdmin'), 'aal2', format('insert into public.payment_topups (payment_id, bank_credit_id, amount_minor) values (%L, %L, 1)', t.id('payX'), cr_x));
  if v not like '%permission denied%' then raise exception 'FAIL: staff wrote a top-up directly: %', v; end if;
  raise notice 'PASS SET-j customers, staff without the second step, reviewers and visitors cannot confirm a top-up, and nobody can read or write top-ups directly';

  -- An admin may complete an operator's underpayment, and the credit leaves the unmatched list.
  v := t.val('authenticated', t.id('uAdmin'), 'aal2', format('(select out_status from public.confirm_topup(%L, %L))', t.id('payX'), cr_x));
  if v <> 'paid' then raise exception 'FAIL: an admin should be able to complete another operator''s underpayment, got %', v; end if;
  select count(*) into n from public.tickets where id = t.id('tkX') and status = 'in_progress' and assignee_id = t.id('sOp2');
  if n <> 1 then raise exception 'FAIL: the admin''s top-up should start work and keep the assigned operator'; end if;
  v := t.val('authenticated', t.id('uOp1'), 'aal2', format('(select count(*) from public.staff_unmatched_credits() where credit_id in (%L, %L, %L, %L, %L))', cr_u1, cr_u2, cr_u3, cr_o2, cr_x));
  if v <> '0' then raise exception 'FAIL: credits used by top-ups must leave the unmatched list, % remain', v; end if;
  raise notice 'PASS SET-k an admin can complete another operator''s underpayment, and used credits leave the unmatched list';

  -- The reconciliation lists top-ups with their credits.

  v := t.val('authenticated', t.id('uAdmin'), 'aal2', '(select count(*) from public.staff_reconciliation(current_date - 1, current_date + 1) where kind = ''topup'' and credit_id is not null and amount_received_minor is not null)');
  if v <> '4' then raise exception 'FAIL: the reconciliation should list four top-ups with their credits, found %', v; end if;
  v := t.val('authenticated', t.id('uAdmin'), 'aal2', format('(select count(*) from public.staff_reconciliation(current_date - 1, current_date + 1) where kind = ''unmatched_credit'' and credit_id in (%L, %L, %L))', cr_u2, cr_u3, cr_x));
  if v <> '0' then raise exception 'FAIL: a top-up credit appeared as unmatched in the reconciliation'; end if;
  raise notice 'PASS SET-l the reconciliation lists every top-up with its bank credit and no longer shows those credits as unmatched';

  -- ===================================================================================================================
  -- 5. Asking for a refund
  -- ===================================================================================================================
  perform public.claim_payment(pg_temp.cust('uA'), r_ref, 'Refund Payer', 400000, now() - interval '1 hour');
  v := t.val('authenticated', t.id('uOp1'), 'aal2', format('(select out_status from public.confirm_payment(%L, %L))', t.id('payR'), cr_r));
  if v <> 'underpaid' then raise exception 'FAIL: the refund fixture should be underpaid, got %', v; end if;

  -- Bad requests first, each with its code, none storing anything.
  for q, r in
    select * from (values
      (format('select * from public.request_refund(%L, %L, %L, %L)', pg_temp.cust('uB'), tk_r, sealed, 'k1'), 'refund_request: ticket_not_found'),
      (format('select * from public.request_refund(%L, %L, %L, %L)', pg_temp.cust('uA'), 'DH-NOSUCH', sealed, 'k1'), 'refund_request: ticket_not_found'),
      (format('select * from public.request_refund(%L, %L, %L, %L)', null, tk_r, sealed, 'k1'), 'refund_request: customer_not_found'),
      (format('select * from public.request_refund(%L, %L, %L, %L)', pg_temp.cust('uA'), tk_r, decode('abcd', 'hex'), 'k1'), 'refund_request: invalid_details'),
      (format('select * from public.request_refund(%L, %L, %L::bytea, %L)', pg_temp.cust('uA'), tk_r, null, 'k1'), 'refund_request: invalid_details'),
      (format('select * from public.request_refund(%L, %L, %L, %L)', pg_temp.cust('uA'), tk_r, sealed, 'bad key!'), 'refund_request: invalid_details'),
      (format('select * from public.request_refund(%L, %L, %L, %L)', pg_temp.cust('uA'), tk_r, sealed, null), 'refund_request: invalid_details'),
      (format('select * from public.request_refund(%L, %L, %L, %L)', pg_temp.cust('uA'), tk_p, sealed, 'k1'), 'refund_request: not_underpaid')
    ) x(q, r)
  loop
    v := t.call(null, null, null, q);
    if v is distinct from r then raise exception 'FAIL: expected % but got % for %', r, v, q; end if;
  end loop;
  select count(*) into n from public.refunds;
  if n <> 0 then raise exception 'FAIL: a rejected refund request was stored'; end if;

  select out_refund_status || ':' || out_amount_minor into v from public.request_refund(pg_temp.cust('uA'), tk_r, sealed, 'k1');
  if v <> 'requested:250000' then raise exception 'FAIL: the refund should be for what was received, got %', v; end if;
  select id into rf from public.refunds where payment_id = t.id('payR');
  select count(*) into n from public.refunds where id = rf and status = 'requested' and amount_minor = 250000 and requested_by_customer = pg_temp.cust('uA')
     and details_ciphertext = sealed and details_key_id = 'k1' and approved_by is null;
  if n <> 1 then raise exception 'FAIL: the refund request was not stored as given'; end if;
  select count(*) into n from public.ticket_events where ticket_id = t.id('tkR') and event_type = 'refund_requested' and visible_to_customer and actor_type = 'customer';
  if n <> 1 then raise exception 'FAIL: the refund request event is missing'; end if;
  select count(*) into n from public.audit_log where action = 'request refund' and entity_id = rf and actor_type = 'customer' and detail::text not like '%ab%ab%ab%';
  if n <> 1 then raise exception 'FAIL: the refund request is not audited, or the audit row carries the sealed details'; end if;
  v := t.call(null, null, null, format('select * from public.request_refund(%L, %L, %L, %L)', pg_temp.cust('uA'), tk_r, sealed, 'k1'));
  if v <> 'refund_request: already_requested' then raise exception 'FAIL: a second open refund request must be refused: %', v; end if;
  raise notice 'PASS SET-m eight bad refund requests are refused with a code; a good one is stored for the amount received, evented and audited without the details, and a second is refused';

  v := t.call('authenticated', t.id('uA'), 'aal1', format('select * from public.request_refund(%L, %L, %L, %L)', pg_temp.cust('uA'), tk_r, sealed, 'k1'));
  if v not like '%permission denied%' then raise exception 'FAIL: a signed-in customer must call the refund request only through the server: %', v; end if;
  v := t.call('authenticated', t.id('uA'), 'aal1', format('select public.withdraw_refund_request(%L, %L)', pg_temp.cust('uA'), tk_r));
  if v not like '%permission denied%' then raise exception 'FAIL: a signed-in customer must call the withdrawal only through the server: %', v; end if;
  raise notice 'PASS SET-n the refund request and its withdrawal belong to the server layer only';

  -- One settlement at a time.
  v := t.call(null, null, null, format('select * from public.claim_payment(%L, %L, %L, 100, now())', pg_temp.cust('uA'), r_ref, 'Refund Payer'));
  if v <> 'claim_payment: refund_pending' then raise exception 'FAIL: a top-up claim must wait for the refund request to be withdrawn: %', v; end if;
  v := t.call('authenticated', t.id('uOp1'), 'aal2', format('select * from public.confirm_topup(%L, %L)', t.id('payR'), cr_spare));
  if v <> 'confirm_topup: refund_pending' then raise exception 'FAIL: a top-up must not be confirmed while a refund is open: %', v; end if;
  raise notice 'PASS SET-o while a refund request is open, neither a top-up claim nor a top-up confirmation is accepted';

  -- ===================================================================================================================
  -- 6. Who can see the refund, and the sealed details
  -- ===================================================================================================================
  v := t.call('authenticated', t.id('uAdmin'), 'aal2', 'select details_ciphertext from public.refunds');
  if v not like '%permission denied%' then raise exception 'FAIL: an admin read the sealed details through the table: %', v; end if;
  v := t.call('authenticated', t.id('uAdmin'), 'aal2', 'select * from public.refunds');
  if v not like '%permission denied%' then raise exception 'FAIL: select * on refunds should be denied because of the sealed column: %', v; end if;
  v := t.val('authenticated', t.id('uAdmin'), 'aal2', '(select count(*) from public.refunds where status = ''requested'')');
  if v <> '1' then raise exception 'FAIL: an admin should read the safe refund columns, saw %', v; end if;
  v := t.val('authenticated', t.id('uOp1'), 'aal2', '(select count(*) from public.refunds where status = ''requested'')');
  if v <> '0' then raise exception 'FAIL: an operator should see no refunds, saw %', v; end if;
  v := t.val('authenticated', t.id('uA'), 'aal1', '(select count(*) from public.refunds where status = ''requested'')');
  if v <> '0' then raise exception 'FAIL: a customer should see no refund rows, saw %', v; end if;
  v := t.call('authenticated', t.id('uAdmin'), 'aal2', format('update public.refunds set status = ''paid'' where id = %L', rf));
  if v not like '%permission denied%' then raise exception 'FAIL: staff updated a refund directly: %', v; end if;
  raise notice 'PASS SET-p the sealed details cannot be read through the table by anyone, operators and customers see no refunds, and refunds cannot be changed directly';

  v := t.val('authenticated', t.id('uAdmin'), 'aal2', '(select count(*) from public.staff_refund_queue() where has_details and status = ''requested'' and amount_minor = 250000)');
  if v <> '1' then raise exception 'FAIL: the refund queue should list the waiting refund, saw %', v; end if;
  v := t.call('authenticated', t.id('uOp1'), 'aal2', 'select * from public.staff_refund_queue()');
  if v <> 'refunds: not_allowed' then raise exception 'FAIL: an operator must not see the refund queue: %', v; end if;
  v := t.call('authenticated', t.id('uAdmin'), 'aal1', 'select * from public.staff_refund_queue()');
  if v <> 'refunds: not_allowed' then raise exception 'FAIL: an admin without the second step must not see the refund queue: %', v; end if;
  v := t.val('authenticated', t.id('uOp1'), 'aal2', format('(select refund_status from public.staff_payment_queue() where payment_reference = %L)', r_ref));
  if v <> 'requested' then raise exception 'FAIL: the payment queue should show the open refund, saw %', v; end if;
  raise notice 'PASS SET-q only a two-step admin sees the refund queue, and operators see on the payment queue that a refund is waiting';

  v := t.val('authenticated', t.id('uAdmin'), 'aal2', format('(select out_ticket_reference from public.refund_for_payout(%L))', rf));
  if v <> tk_r then raise exception 'FAIL: the payout check should return the ticket, got %', v; end if;
  if t.call('authenticated', t.id('uOp1'), 'aal2', format('select * from public.refund_for_payout(%L)', rf)) <> 'refunds: not_allowed'
     or t.call('authenticated', t.id('uAdmin'), 'aal2', format('select * from public.refund_for_payout(%L)', gen_random_uuid())) <> 'refunds: refund_not_found' then
    raise exception 'FAIL: the payout check must refuse operators and unknown refunds';
  end if;
  select count(*) into n from public.read_refund_details(rf, t.id('sAdmin'), 'Paying the refund') d where d.out_ciphertext = sealed and d.out_key_id = 'k1' and d.out_ticket_id = t.id('tkR');
  if n <> 1 then raise exception 'FAIL: the logged read should return the sealed details with the ticket'; end if;
  select count(*) into n from public.audit_log where action = 'refund_details_read' and entity_id = rf and actor_id = t.id('sAdmin') and detail ->> 'reason' = 'Paying the refund';
  if n <> 1 then raise exception 'FAIL: every read of the details must be audited with its reason, found %', n; end if;
  v := t.call(null, null, null, format('select * from public.read_refund_details(%L, %L, %L)', rf, t.id('sAdmin'), '  '));
  if v not like '%a reason is required%' then raise exception 'FAIL: a read without a reason must be refused: %', v; end if;
  v := t.call('authenticated', t.id('uAdmin'), 'aal2', format('select * from public.read_refund_details(%L, %L, %L)', rf, t.id('sAdmin'), 'x'));
  if v not like '%permission denied%' then raise exception 'FAIL: a signed-in admin must not call the logged read directly: %', v; end if;
  raise notice 'PASS SET-r the payout check is for admins, and the details are returned only by the server-layer function that audits every read with its reason';

  -- ===================================================================================================================
  -- 7. Withdrawing a refund request
  -- ===================================================================================================================
  v := t.call(null, null, null, format('select public.withdraw_refund_request(%L, %L)', pg_temp.cust('uB'), tk_r));
  if v <> 'refund_request: no_open_request' then raise exception 'FAIL: another customer must not withdraw the request: %', v; end if;
  v := public.withdraw_refund_request(pg_temp.cust('uA'), tk_r);
  if v <> 'withdrawn' then raise exception 'FAIL: the withdrawal did not return withdrawn: %', v; end if;
  select count(*) into n from public.refunds where id = rf and status = 'withdrawn' and withdrawn_at is not null and details_ciphertext is null and details_key_id is null;
  if n <> 1 then raise exception 'FAIL: a withdrawn refund must have its details wiped'; end if;
  select count(*) into n from public.ticket_events where ticket_id = t.id('tkR') and event_type = 'refund_withdrawn' and visible_to_customer;
  if n <> 1 then raise exception 'FAIL: the withdrawal event is missing'; end if;
  v := t.call(null, null, null, format('select public.withdraw_refund_request(%L, %L)', pg_temp.cust('uA'), tk_r));
  if v <> 'refund_request: no_open_request' then raise exception 'FAIL: a second withdrawal must be refused: %', v; end if;
  v := t.val('authenticated', t.id('uAdmin'), 'aal2', '(select count(*) from public.staff_refund_queue())');
  if v <> '0' then raise exception 'FAIL: a withdrawn refund must leave the queue'; end if;
  select out_status into v from public.claim_payment(pg_temp.cust('uA'), r_ref, 'Refund Payer', 150000, now() - interval '1 minute');
  if v <> 'underpaid' then raise exception 'FAIL: after a withdrawal the customer can claim a top-up again: %', v; end if;
  raise notice 'PASS SET-s a withdrawal wipes the details, leaves the queue, is evented, cannot be done twice or by another customer, and reopens the top-up route';

  select out_refund_status into v from public.request_refund(pg_temp.cust('uA'), tk_r, sealed, 'k1');
  select id into rf2 from public.refunds where payment_id = t.id('payR') and status = 'requested';
  if rf2 is null or rf2 = rf then raise exception 'FAIL: after a withdrawal a new refund request must be possible'; end if;
  raise notice 'PASS SET-t a customer can ask for a refund again after withdrawing';

  -- ===================================================================================================================
  -- 8. Paying the refund
  -- ===================================================================================================================
  for q, r in
    select * from (values
      (format('select public.record_refund_paid(%L, %L)', rf2, 'TRF-REF-1'), 'uOp1:aal2:refunds: not_allowed'),
      (format('select public.record_refund_paid(%L, %L)', rf2, 'TRF-REF-1'), 'uAdmin:aal1:refunds: not_allowed'),
      (format('select public.record_refund_paid(%L, %L)', rf2, 'TRF-REF-1'), 'uRev:aal2:refunds: not_allowed'),
      (format('select public.record_refund_paid(%L, %L)', rf2, 'ab'), 'uAdmin:aal2:refunds: invalid_bank_reference'),
      (format('select public.record_refund_paid(%L, %L)', rf2, repeat('x', 81)), 'uAdmin:aal2:refunds: invalid_bank_reference'),
      (format('select public.record_refund_paid(%L, %L)', rf2, null), 'uAdmin:aal2:refunds: invalid_bank_reference'),
      (format('select public.record_refund_paid(%L, %L)', gen_random_uuid(), 'TRF-REF-1'), 'uAdmin:aal2:refunds: refund_not_found'),
      (format('select public.record_refund_paid(%L, %L)', rf, 'TRF-REF-1'), 'uAdmin:aal2:refunds: not_open')
    ) x(q, r)
  loop
    v := t.call('authenticated', t.id(split_part(r, ':', 1)), split_part(r, ':', 2), q);
    if v is distinct from substr(r, length(split_part(r, ':', 1)) + length(split_part(r, ':', 2)) + 3) then raise exception 'FAIL: expected % but got % for %', r, v, q; end if;
  end loop;
  v := t.call('anon', null, null, format('select public.record_refund_paid(%L, %L)', rf2, 'TRF-REF-1'));
  if v not like '%permission denied%' then raise exception 'FAIL: a visitor reached record_refund_paid: %', v; end if;
  select count(*) into n from public.refunds where id = rf2 and status = 'requested' and details_ciphertext is not null;
  if n <> 1 then raise exception 'FAIL: a refused payout changed the refund'; end if;
  raise notice 'PASS SET-u only a two-step admin can record a refund as paid; operators, reviewers, unverified admins, visitors, a bad or missing bank reference, unknown and settled refunds are all refused';

  update public.app_settings set value = '6'::jsonb where key = 'refund_purge_hours';
  v := t.val('authenticated', t.id('uAdmin'), 'aal2', format('public.record_refund_paid(%L, %L)', rf2, '  TRF-REF-1  '));
  update public.app_settings set value = '24'::jsonb where key = 'refund_purge_hours';
  if v <> 'paid' then raise exception 'FAIL: the payout did not return paid: %', v; end if;
  select count(*) into n from public.refunds where id = rf2 and status = 'paid' and approved_by = t.id('sAdmin') and paid_at is not null and bank_reference = 'TRF-REF-1'
     and details_ciphertext is null and details_key_id is null;
  if n <> 1 then raise exception 'FAIL: a paid refund must record the admin, the time and the bank reference and wipe the details'; end if;
  select count(*) into n from public.payments where id = t.id('payR') and status = 'refunded';
  if n <> 1 then raise exception 'FAIL: the payment should be refunded'; end if;
  select count(*) into n from public.tickets where id = t.id('tkR') and status = 'closed' and close_reason = 'cancelled' and purge_due_at between now() + interval '5 hours' and now() + interval '7 hours';
  if n <> 1 then raise exception 'FAIL: the ticket should close as cancelled with a purge date from the setting (6 hours)'; end if;
  select count(*) into n from public.ticket_events where ticket_id = t.id('tkR') and event_type = 'refund_paid' and visible_to_customer and actor_type = 'staff';
  if n <> 1 then raise exception 'FAIL: the refund_paid event is missing'; end if;
  select count(*) into n from public.audit_log where action = 'record refund paid' and entity_id = rf2 and actor_id = t.id('sAdmin') and detail ->> 'bank_reference' = 'TRF-REF-1';
  if n <> 1 then raise exception 'FAIL: the payout is not audited'; end if;
  v := t.call(null, null, null, format('select * from public.claim_payment(%L, %L, %L, 100, now())', pg_temp.cust('uA'), r_ref, 'Refund Payer'));
  if v <> 'claim_payment: not_claimable' then raise exception 'FAIL: a refunded payment must not be claimable: %', v; end if;
  v := t.call('authenticated', t.id('uOp1'), 'aal2', format('select * from public.confirm_topup(%L, %L)', t.id('payR'), cr_spare));
  if v <> 'confirm_topup: not_underpaid' then raise exception 'FAIL: a refunded payment must not take a top-up: %', v; end if;
  v := t.val('authenticated', t.id('uAdmin'), 'aal2', '(select count(*) from public.staff_refund_queue())');
  if v <> '0' then raise exception 'FAIL: a paid refund must leave the queue'; end if;
  v := t.val('authenticated', t.id('uAdmin'), 'aal2', '(select count(*) from public.staff_reconciliation(current_date - 1, current_date + 1) where kind = ''refund'' and amount_received_minor = 250000 and bank_reference = ''TRF-REF-1'' and confirmed_by_name = ''Admin'')');
  if v <> '1' then raise exception 'FAIL: the reconciliation should list the paid refund with its bank reference and admin, saw %', v; end if;
  raise notice 'PASS SET-v a paid refund records the admin, time and bank reference, wipes the details, refunds the payment, closes the ticket with a purge date from the setting, is evented and audited, and shows in the reconciliation';

  -- ===================================================================================================================
  -- 9. The purge and the constraints
  -- ===================================================================================================================
  perform public.claim_payment(pg_temp.cust('uA'), g_ref, 'Purge Payer', 450000, now() - interval '1 hour');
  perform t.val('authenticated', t.id('uOp1'), 'aal2', format('(select out_status from public.confirm_payment(%L, %L))', t.id('payG'), cr_g));
  perform public.request_refund(pg_temp.cust('uA'), tk_g, sealed, 'k1');
  select id into rf from public.refunds where payment_id = t.id('payG');
  v := (public.purge_ticket(t.id('tkG'), 'test') ->> 'refund_details');
  if v <> '1' then raise exception 'FAIL: the purge should report one set of refund details wiped, got %', v; end if;
  select count(*) into n from public.refunds where id = rf and details_ciphertext is null and details_key_id is null;
  if n <> 1 then raise exception 'FAIL: the purge left refund details behind'; end if;
  select count(*) into n from public.audit_log where action = 'ticket_purged' and entity_id = t.id('tkG') and (detail ->> 'refund_details')::int = 1;
  if n <> 1 then raise exception 'FAIL: the purge audit row should count the refund details'; end if;
  select count(*) into n from public.payments where id = t.id('payG') and sender_name is null;
  if n <> 1 then raise exception 'FAIL: the purge no longer clears the sender name'; end if;
  v := t.val('authenticated', t.id('uAdmin'), 'aal2', '(select count(*) from public.staff_refund_queue())');
  if v <> '0' then raise exception 'FAIL: a refund on a purged ticket must not be offered for payout'; end if;
  raise notice 'PASS SET-w the purge wipes refund details that were never used, is audited, and keeps the earlier purge behaviour';

  v := t.call(null, null, null, format('update public.refunds set details_ciphertext = %L, details_key_id = ''k1'' where id = %L', sealed, rf2));
  if v not like '%refunds_details_only_while_open%' then raise exception 'FAIL: sealed details were allowed on a paid refund: %', v; end if;
  v := t.call(null, null, null, format('update public.refunds set details_ciphertext = %L where id = %L', sealed, rf));
  if v not like '%refunds_details_only_while_open%' then raise exception 'FAIL: sealed details without a key id were allowed: %', v; end if;
  v := t.call(null, null, null, format('insert into public.refunds (payment_id, amount_minor, reason, status) values (%L, 1, ''x'', ''requested'')', t.id('payG')));
  if v not like '%refunds_one_open_per_payment%' then raise exception 'FAIL: a second open refund on one payment was allowed: %', v; end if;
  v := t.call(null, null, null, format('update public.refunds set status = ''made-up'' where id = %L', rf2));
  if v not like '%refunds_status_check%' then raise exception 'FAIL: an invalid refund status was allowed: %', v; end if;
  raise notice 'PASS SET-x the database refuses sealed details on a settled refund or without a key id, a second open refund, and an unknown refund status';

  -- ===================================================================================================================
  -- 10. Unchanged rules and the migration log
  -- ===================================================================================================================
  perform set_config('request.jwt.claims', t.claims(t.id('uB'), 'aal1'), true);
  set local role authenticated;
  select count(*) into n from public.payments;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  if n <> 1 then raise exception 'FAIL: customer B should see exactly their own payment, saw %', n; end if;
  perform set_config('request.jwt.claims', t.claims(t.id('uA'), 'aal1'), true);
  set local role authenticated;
  select count(*) into n from public.payments where settle_by is not null or topup_claimed_at is not null or id is not null;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  if n <> 6 then raise exception 'FAIL: customer A should read their own six payments with the new columns, saw %', n; end if;
  raise notice 'PASS SET-y customers read their own payments, including the new columns, and no one else''s';

  select count(*) into n from public.applied_migrations where filename = '20261207000100_underpayment_settlement.sql';
  if n <> 1 then raise exception 'FAIL: the migration did not record itself'; end if;
  raise notice 'PASS SET-z the migration records itself in the log';

end $$;

rollback;
\echo ALL UNDERPAYMENT SETTLEMENT TESTS PASSED
