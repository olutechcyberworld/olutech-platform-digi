-- Phase 2 access-control and integrity tests. Everything runs in one transaction that is rolled back.
\set ON_ERROR_STOP on
begin;
update public.app_settings set value = 'true'::jsonb where key = 'require_second_approver'; -- the two-person rule, when switched on

create schema t;
create function t.id(n text) returns uuid language sql immutable as $$ select md5(n)::uuid $$;
create function t.claims(uid uuid, aal text) returns text language sql as
  $$ select json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal, 'session_id', uid)::text $$;
create function t.ok(cond boolean, msg text) returns void language plpgsql as
  $$ begin if cond is not true then raise exception 'FAIL: %', msg; end if; raise notice 'PASS %', msg; end $$;

-- Rows returned by a query when run as a database role with a given sign-in (uid) and assurance level (aal1 or aal2).
-- The proof the server would send for a session (here the session id is the sign-in id), for the five-minute bucket
-- p_back buckets ago. The key is the test key that the fixtures put in server_secrets.
create function t.proof(p_session uuid, p_back int) returns text language plpgsql as $$
begin
  return encode(extensions.hmac(p_session::text || ':' || (floor(extract(epoch from now()) / 300)::bigint - p_back),
                                'test-staff-proof-key-0123456789abcdef', 'sha256'), 'hex');
end $$;
create function t.n(r text, uid uuid, aal text, q text) returns bigint language plpgsql as $$
declare c bigint;
begin
  perform set_config('request.jwt.claims', t.claims(uid, aal), true);
  perform set_config('request.headers', case when uid is null then '' else json_build_object('x-staff-proof', t.proof(uid, 0))::text end, true);
  execute format('set local role %I', r);
  execute 'select count(*) from (' || q || ') x' into c;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.headers', '', true);
  return c;
end $$;
-- Rows changed by a statement run as that role.
create function t.rows(r text, uid uuid, aal text, q text) returns bigint language plpgsql as $$
declare c bigint;
begin
  perform set_config('request.jwt.claims', t.claims(uid, aal), true);
  perform set_config('request.headers', case when uid is null then '' else json_build_object('x-staff-proof', t.proof(uid, 0))::text end, true);
  execute format('set local role %I', r);
  execute q;
  get diagnostics c = row_count;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.headers', '', true);
  return c;
end $$;
-- The error code if the statement fails, otherwise null. The role is restored either way.
create function t.fails(r text, uid uuid, aal text, q text) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claims', t.claims(uid, aal), true);
  perform set_config('request.headers', case when uid is null then '' else json_build_object('x-staff-proof', t.proof(uid, 0))::text end, true);
  execute format('set local role %I', r);
  execute q;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.headers', '', true);
  return null;
exception when others then
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.headers', '', true);
  return sqlstate;
end $$;
-- The error message if the statement fails (run as the current role), otherwise null.
create function t.err(q text) returns text language plpgsql as $$
begin execute q; return null; exception when others then return sqlerrm; end $$;

-- ===========================================================================
-- Fixtures (built as the database owner)
-- ===========================================================================
insert into public.staff_users (id, email, full_name, role) values
  (t.id('sAdmin'), 'admin@staff.test', 'Admin', 'admin'),
  (t.id('sOp1'),   'op1@staff.test',   'Operator One', 'operator'),
  (t.id('sOp2'),   'op2@staff.test',   'Operator Two', 'operator'),
  (t.id('sRev'),   'rev@staff.test',   'Reviewer', 'reviewer');

-- An operator or reviewer holds the matching role (patch 0017: a role has no door any more).
insert into public.staff_assignments (staff_id, role)
select s.id, s.role from public.staff_users s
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

insert into public.services (id, category_id, slug, service_class, status)
  select t.id('svc1'), id, 'fixture-cv', 'remote', 'active' from public.service_categories where slug = 'cvs-and-letters';
insert into public.services (id, category_id, slug, service_class, status)
  select t.id('svc2'), id, 'letters', 'remote', 'active' from public.service_categories where slug = 'cvs-and-letters';

insert into public.service_versions (id, service_id, version_number, created_by) values (t.id('v1'), t.id('svc1'), 1, t.id('sAdmin'));
insert into public.service_translations (service_version_id, language, labels, complete, reviewed_by)
  values (t.id('v1'), 'en', '{"name":"CV writing"}', true, t.id('sRev'));
insert into public.service_translations (service_version_id, language, labels, complete)
  values (t.id('v1'), 'yo', '{"name":"Kikọ CV"}', false);
update public.service_versions set status = 'approved', approved_by = t.id('sRev') where id = t.id('v1');
update public.service_versions set status = 'published', published_by = t.id('sAdmin') where id = t.id('v1');

insert into public.prices (service_id, price_key, list_price_minor, effective_from, created_by)
  values (t.id('svc1'), 'base', 500000, now() - interval '30 days', t.id('sAdmin'));

insert into public.tickets (id, channel, ticket_type, customer_id, service_version_id, status, assignee_id) values
  (t.id('tkA'), 'website', 'service_request', (select customer_id from public.customer_identities where auth_user_id = t.id('uA')), t.id('v1'), 'in_progress', t.id('sOp1')),
  (t.id('tkB'), 'website', 'service_request', (select customer_id from public.customer_identities where auth_user_id = t.id('uB')), t.id('v1'), 'in_progress', t.id('sOp2'));
insert into public.tickets (id, ticket_type, customer_id, status) values
  (t.id('tkU'),  'enquiry', (select customer_id from public.customer_identities where auth_user_id = t.id('uA')), 'new'),
  (t.id('tkU2'), 'enquiry', (select customer_id from public.customer_identities where auth_user_id = t.id('uB')), 'new'),
  (t.id('tkR'),  'enquiry', (select customer_id from public.customer_identities where auth_user_id = t.id('uB')), 'in_review');

insert into public.ticket_answers (ticket_id, field_key, is_sensitive, value, ciphertext, key_id) values
  (t.id('tkA'), 'full_name', false, '"Ada Obi"', null, null),
  (t.id('tkA'), 'nin', true, null, '\xdeadbeef', 'k1'),
  (t.id('tkB'), 'full_name', false, '"Bola Eze"', null, null),
  (t.id('tkB'), 'nin', true, null, '\xfeedface', 'k1');
insert into public.ticket_events (ticket_id, event_type, actor_type, payload, visible_to_customer) values
  (t.id('tkA'), 'status_changed', 'system', '{}', true),
  (t.id('tkA'), 'staff_note', 'staff', '{"note":"internal"}', false),
  (t.id('tkB'), 'status_changed', 'system', '{}', true),
  (t.id('tkB'), 'staff_note', 'staff', '{"note":"internal"}', false);
insert into public.price_lines (ticket_id, line_type, description, unit_amount_minor, amount_minor) values
  (t.id('tkA'), 'base', 'CV', 500000, 500000), (t.id('tkB'), 'base', 'CV', 500000, 500000);
insert into public.payments (id, ticket_id, payment_method_id, amount_expected_minor, status, sender_name)
  select t.id('payA'), t.id('tkA'), id, 500000, 'pending', 'Ada Obi' from public.payment_methods where code = 'bank_transfer';
insert into public.payments (id, ticket_id, payment_method_id, amount_expected_minor, status, sender_name)
  select t.id('payB'), t.id('tkB'), id, 500000, 'pending', 'Bola Eze' from public.payment_methods where code = 'bank_transfer';
insert into public.documents (ticket_id, kind, storage_path, original_filename, checksum_sha256, size_bytes) values
  (t.id('tkA'), 'deliverable', 'tickets/a/cv.pdf', 'Ada Obi CV.pdf', 'abc123', 1000),
  (t.id('tkB'), 'deliverable', 'tickets/b/cv.pdf', 'Bola Eze CV.pdf', 'def456', 1000);
insert into public.acknowledgements (ticket_id, kind, text_version, language) values
  (t.id('tkA'), 'deletion_terms', 'v1', 'en'), (t.id('tkB'), 'deletion_terms', 'v1', 'en');
insert into public.deliveries (ticket_id, status) values (t.id('tkA'), 'sent'), (t.id('tkB'), 'sent');
insert into public.notifications (ticket_id, customer_id, channel) values
  (t.id('tkA'), (select customer_id from public.customer_identities where auth_user_id = t.id('uA')), 'email'),
  (t.id('tkB'), (select customer_id from public.customer_identities where auth_user_id = t.id('uB')), 'email');
insert into public.consents (customer_id, scope, text_version, language, channel) values
  ((select customer_id from public.customer_identities where auth_user_id = t.id('uA')), 'account_terms', 'v1', 'en', 'website'),
  ((select customer_id from public.customer_identities where auth_user_id = t.id('uB')), 'account_terms', 'v1', 'en', 'website');
insert into public.bank_credits (credited_at, amount_minor, narration) values (now(), 500000, 'transfer');
insert into public.secure_links (ticket_id, purpose, token_hash, expires_at) values (t.id('tkA'), 'intake', 'hash-a', now() + interval '1 hour');
insert into public.deletion_tasks (ticket_id, assigned_staff_id, due_at) values
  (t.id('tkA'), t.id('sOp1'), now() + interval '7 days'), (t.id('tkB'), t.id('sOp2'), now() + interval '7 days');

-- ===========================================================================
-- 1. Setup behaves: staff are linked and never become customers
-- ===========================================================================
select t.ok((select count(*) from public.customers where email like '%@staff.test') = 0, '1a staff emails never get a customer profile');
select t.ok((select count(*) from public.staff_users where auth_user_id is not null) = 4, '1b all four staff records linked to their sign-in');
select t.ok((select count(*) from public.customers where email like '%@cust.test') = 2, '1c customers were created normally');

-- ===========================================================================
-- 2. Customer isolation: one customer cannot read another's records
-- ===========================================================================
select t.ok(t.n('authenticated', t.id('uA'), 'aal1', 'select 1 from public.tickets') = 2, '2a customer A sees exactly their two tickets');
select t.ok(t.n('authenticated', t.id('uA'), 'aal1', format('select 1 from public.tickets where id = %L', t.id('tkB'))) = 0, '2b customer A cannot see customer B''s ticket');
select t.ok(t.n('authenticated', t.id('uB'), 'aal1', 'select 1 from public.tickets') = 3, '2c customer B sees only their three tickets');

do $$
declare tbl text; uid uuid := t.id('uA'); n bigint;
begin
  -- one own row each, and the other customer's row invisible, for every ticket-linked table
  foreach tbl in array array['payments', 'price_lines', 'documents', 'deliveries', 'acknowledgements'] loop
    n := t.n('authenticated', uid, 'aal1', format('select 1 from public.%I', tbl));
    if n <> 1 then raise exception 'FAIL: customer A sees % rows in % (expected 1)', n, tbl; end if;
  end loop;
  foreach tbl in array array['notifications', 'consents'] loop
    n := t.n('authenticated', uid, 'aal1', format('select 1 from public.%I', tbl));
    if n <> 1 then raise exception 'FAIL: customer A sees % rows in % (expected 1)', n, tbl; end if;
  end loop;
  raise notice 'PASS 2d customer A sees only their own payments, price lines, documents, deliveries, acknowledgements, notifications and consents';
end $$;

select t.ok(t.n('authenticated', t.id('uA'), 'aal1', 'select 1 from public.ticket_events') = 1, '2e customer sees only customer-visible events, not internal staff notes');
select t.ok(t.n('authenticated', t.id('uA'), 'aal1', 'select 1 from public.ticket_answers') = 0, '2f customers cannot read ticket answers directly (server layer only)');

do $$
declare tbl text; n bigint;
begin
  foreach tbl in array array['staff_users', 'service_categories', 'services', 'service_versions', 'service_translations', 'audio_clips',
      'prices', 'app_settings', 'payment_methods', 'bank_credits', 'refunds', 'reminders', 'deletion_tasks',
      'notification_templates', 'audit_log', 'profile_merges'] loop
    n := t.n('authenticated', t.id('uA'), 'aal1', format('select 1 from public.%I', tbl));
    if n <> 0 then raise exception 'FAIL: customer A can see % rows in staff-only table %', n, tbl; end if;
  end loop;
  raise notice 'PASS 2g customers see nothing in any staff-only table';
end $$;

select t.ok(t.fails('authenticated', t.id('uA'), 'aal1', 'select 1 from public.secure_links') = '42501', '2h secure_links is closed to customers entirely');
select t.ok(t.fails('authenticated', t.id('uA'), 'aal1', format('insert into public.tickets (customer_id) values (%L)', (select customer_id from public.customer_identities where auth_user_id = t.id('uA')))) = '42501', '2i customers cannot create tickets directly');
select t.ok(t.rows('authenticated', t.id('uA'), 'aal1', format('update public.tickets set status = %L where id = %L', 'completed', t.id('tkA'))) = 0, '2j customers cannot change ticket status');
select t.ok(t.fails('authenticated', t.id('uA'), 'aal1', 'delete from public.tickets') = '42501', '2k customers cannot delete tickets');
select t.ok(t.fails('authenticated', t.id('uA'), 'aal1', format('insert into public.consents (customer_id, scope, text_version, language, channel) values (%L, %L, %L, %L, %L)', (select customer_id from public.customer_identities where auth_user_id = t.id('uA')), 'marketing', 'v1', 'en', 'website')) = '42501', '2l customers cannot insert consent rows from the browser (server layer records it)');
select t.ok(t.fails('authenticated', t.id('uA'), 'aal1', 'update public.price_lines set amount_minor = 1') = '42501', '2m customers cannot edit their quoted price');
select t.ok(t.fails('authenticated', t.id('uA'), 'aal1', 'select public.purge_ticket(gen_random_uuid())') = '42501', '2n customers cannot run the purge');

-- ===========================================================================
-- 3. Visitors (anonymous) see only the public views
-- ===========================================================================
select t.ok(t.n('anon', null, null, 'select 1 from public.available_services') = 1, '3a visitors can list available services');
select t.ok(t.n('anon', null, null, 'select 1 from public.current_prices') = 1, '3b visitors can read current prices');
select t.ok(t.n('anon', null, null, 'select 1 from public.published_service_translations') = 1, '3c visitors see only complete translations (Yoruba draft hidden)');
select t.ok(t.fails('anon', null, null, 'select 1 from public.services') = '42501', '3d visitors cannot read the services table');
select t.ok(t.fails('anon', null, null, 'select 1 from public.prices') = '42501', '3e visitors cannot read the price history');
select t.ok(t.fails('anon', null, null, 'select 1 from public.tickets') = '42501', '3f visitors cannot read tickets');
select t.ok(t.fails('anon', null, null, 'select 1 from public.service_versions') = '42501', '3g visitors cannot read versions (workflow stays private)');

-- ===========================================================================
-- 4. Staff without the second step see nothing (two-step verification is enforced by the database)
-- ===========================================================================
select t.ok(t.n('authenticated', t.id('uOp1'), 'aal1', 'select 1 from public.tickets') = 0, '4a operator at aal1 sees no tickets');
select t.ok(t.n('authenticated', t.id('uAdmin'), 'aal1', 'select 1 from public.tickets') = 0, '4b admin at aal1 sees no tickets');
select t.ok(t.n('authenticated', t.id('uAdmin'), 'aal1', 'select 1 from public.customers') = 0, '4c admin at aal1 sees no customers');
select t.ok(t.n('authenticated', t.id('uAdmin'), 'aal1', 'select 1 from public.audit_log') = 0, '4d admin at aal1 cannot read the audit log');
select t.ok(t.n('authenticated', t.id('uAdmin'), 'aal1', 'select 1 from public.staff_users') = 1, '4e staff can read only their own record at aal1, so the app can ask for the second step');
select t.ok(t.fails('authenticated', t.id('uAdmin'), 'aal1', format('insert into public.staff_users (email, role, invited_by) values (%L, %L, %L)', 'x@staff.test', 'operator', t.id('sAdmin'))) = '42501', '4f admin at aal1 cannot create staff');

-- ===========================================================================
-- 5. Staff roles at aal2
-- ===========================================================================
select t.ok(t.n('authenticated', t.id('uOp1'), 'aal2', 'select 1 from public.tickets') = 4, '5a operator sees own assigned ticket plus the three unassigned ones');
select t.ok(t.n('authenticated', t.id('uOp1'), 'aal2', format('select 1 from public.tickets where id = %L', t.id('tkB'))) = 0, '5b operator cannot see a ticket assigned to another operator');
select t.ok(t.n('authenticated', t.id('uOp1'), 'aal2', 'select 1 from public.ticket_answers') = 1, '5c operator reads only non-sensitive answers of an assigned ticket');
select t.ok(t.n('authenticated', t.id('uOp1'), 'aal2', 'select 1 from public.ticket_answers where is_sensitive') = 0, '5d nobody can read ciphertext through the data API');
select t.ok(t.n('authenticated', t.id('uOp1'), 'aal2', 'select 1 from public.payments') = 1, '5e operator sees only assigned tickets'' payments');
select t.ok(t.n('authenticated', t.id('uOp1'), 'aal2', 'select 1 from public.documents') = 1, '5f operator sees only assigned tickets'' documents');
select t.ok(t.n('authenticated', t.id('uOp1'), 'aal2', 'select 1 from public.bank_credits') = 1, '5g operators can see bank credits for reconciliation');
select t.ok(t.n('authenticated', t.id('uOp1'), 'aal2', 'select 1 from public.customers') = 1, '5h operator sees only the customer of an assigned ticket');
select t.ok(t.n('authenticated', t.id('uOp1'), 'aal2', 'select 1 from public.audit_log') = 0, '5i operator cannot read the audit log');
select t.ok(t.n('authenticated', t.id('uOp1'), 'aal2', 'select 1 from public.prices') = 0, '5j operator cannot read the price history');
select t.ok(t.n('authenticated', t.id('uOp1'), 'aal2', 'select 1 from public.app_settings') = 0, '5k operator cannot read settings');
select t.ok(t.n('authenticated', t.id('uOp1'), 'aal2', 'select 1 from public.staff_users') = 1, '5l operator sees only their own staff record');
select t.ok(t.rows('authenticated', t.id('uOp1'), 'aal2', format('update public.tickets set status = %L where id = %L', 'on_hold', t.id('tkA'))) = 1, '5m operator can update an assigned ticket');
select t.ok(t.rows('authenticated', t.id('uOp1'), 'aal2', format('update public.tickets set status = %L where id = %L', 'completed', t.id('tkB'))) = 0, '5n operator cannot update another operator''s ticket');
select t.ok(t.rows('authenticated', t.id('uOp1'), 'aal2', format('update public.tickets set assignee_id = %L where id = %L', t.id('sOp1'), t.id('tkU'))) = 1, '5o operator can claim an unassigned ticket for themselves');
select t.ok(t.fails('authenticated', t.id('uOp1'), 'aal2', format('update public.tickets set assignee_id = %L where id = %L', t.id('sOp2'), t.id('tkU2'))) = '42501', '5p operator cannot hand an unassigned ticket to someone else');
select t.ok(t.rows('authenticated', t.id('uOp1'), 'aal2', format('insert into public.ticket_events (ticket_id, event_type, actor_type, actor_id) values (%L, %L, %L, %L)', t.id('tkA'), 'staff_note', 'staff', t.id('sOp1'))) = 1, '5q operator can add a staff note to an assigned ticket');
select t.ok(t.fails('authenticated', t.id('uOp1'), 'aal2', format('insert into public.ticket_events (ticket_id, event_type, actor_type, actor_id) values (%L, %L, %L, %L)', t.id('tkB'), 'staff_note', 'staff', t.id('sOp1'))) = '42501', '5r operator cannot write notes on another operator''s ticket');
select t.ok(t.fails('authenticated', t.id('uOp1'), 'aal2', format('insert into public.ticket_events (ticket_id, event_type, actor_type, actor_id) values (%L, %L, %L, %L)', t.id('tkA'), 'staff_note', 'staff', t.id('sOp2'))) = '42501', '5s operator cannot write a note in someone else''s name');
select t.ok(t.n('authenticated', t.id('uOp1'), 'aal2', 'select 1 from public.deletion_tasks') = 1, '5t operator sees only their own deletion task');
select t.ok(t.rows('authenticated', t.id('uOp1'), 'aal2', format('update public.deletion_tasks set status = %L, attested_at = now() where ticket_id = %L', 'done', t.id('tkA'))) = 1, '5u operator can attest their own deletion task');
select t.ok(t.rows('authenticated', t.id('uOp1'), 'aal2', format('update public.deletion_tasks set status = %L, attested_at = now() where ticket_id = %L', 'done', t.id('tkB'))) = 0, '5v operator cannot attest another operator''s task');

select t.ok(t.n('authenticated', t.id('uRev'), 'aal2', 'select 1 from public.tickets') = 1, '5w reviewer sees only tickets waiting for review');
select t.ok(t.n('authenticated', t.id('uRev'), 'aal2', 'select 1 from public.payments') = 0, '5x reviewer cannot see payments');
select t.ok(t.n('authenticated', t.id('uRev'), 'aal2', 'select 1 from public.ticket_answers') = 0, '5y reviewer cannot see answers');
select t.ok(t.n('authenticated', t.id('uRev'), 'aal2', 'select 1 from public.service_versions') >= 1, '5z reviewer can read the catalogue');

select t.ok(t.n('authenticated', t.id('uAdmin'), 'aal2', 'select 1 from public.tickets') = 5, '5aa admin sees every ticket');
select t.ok(t.n('authenticated', t.id('uAdmin'), 'aal2', 'select 1 from public.customers') = 2, '5ab admin sees every customer');
select t.ok(t.n('authenticated', t.id('uAdmin'), 'aal2', 'select 1 from public.audit_log') >= 1, '5ac admin can read the audit log');
select t.ok(t.n('authenticated', t.id('uAdmin'), 'aal2', 'select 1 from public.ticket_answers where is_sensitive') = 0, '5ad even admins cannot read ciphertext through the data API');

-- an inactive staff member loses all access
update public.staff_users set active = false where id = t.id('sOp2');
select t.ok(t.n('authenticated', t.id('uOp2'), 'aal2', 'select 1 from public.tickets') = 0, '5ae a deactivated staff member sees nothing, even with the second step');
update public.staff_users set active = true where id = t.id('sOp2');

-- ===========================================================================
-- 6. Staff management
-- ===========================================================================
select t.ok(t.rows('authenticated', t.id('uAdmin'), 'aal2', format('insert into public.staff_users (email, full_name, role, invited_by) values (%L, %L, %L, %L)', 'New.Person@Staff.test', 'New Person', 'operator', t.id('sAdmin'))) = 1, '6a admin can invite staff');
select t.ok((select email from public.staff_users where full_name = 'New Person') = 'new.person@staff.test', '6b staff emails are normalised to lower case');
select t.ok(t.fails('authenticated', t.id('uOp1'), 'aal2', format('insert into public.staff_users (email, role, invited_by) values (%L, %L, %L)', 'y@staff.test', 'operator', t.id('sOp1'))) = '42501', '6c operators cannot create staff');
select t.ok(t.fails('authenticated', t.id('uAdmin'), 'aal2', format('insert into public.staff_users (email, role, invited_by) values (%L, %L, %L)', 'z@staff.test', 'operator', t.id('sOp1'))) = '42501', '6d an invitation must name the real inviter');
select t.ok(t.fails('authenticated', t.id('uAdmin'), 'aal2', format('update public.staff_users set role = %L where id = %L', 'operator', t.id('sAdmin'))) = 'P0001', '6e the last active admin cannot be demoted');
select t.ok(t.err(format('update public.staff_users set active = false where id = %L', t.id('sAdmin'))) like '%at least one active admin%', '6f the last active admin cannot be deactivated');
select t.ok(t.err(format('delete from public.staff_users where id = %L', t.id('sAdmin'))) is not null, '6g the last active admin cannot be deleted');
select t.ok(t.rows('authenticated', t.id('uOp1'), 'aal2', format('update public.staff_users set role = %L where id = %L', 'admin', t.id('sOp1'))) = 0, '6h an operator cannot promote themselves');

-- ===========================================================================
-- 7. Service versions: immutability and the two-person rule
-- ===========================================================================
select t.ok(t.err(format('update public.service_versions set grace_days = 10 where id = %L', t.id('v1'))) like '%immutable%', '7a a published version cannot be edited');
select t.ok(t.err(format('delete from public.service_versions where id = %L', t.id('v1'))) like '%cannot be deleted%', '7b a published version cannot be deleted');
select t.ok(t.err(format('update public.service_translations set labels = %L where service_version_id = %L and language = %L', '{}', t.id('v1'), 'en')) like '%frozen%', '7c translations of a published version are frozen');
select t.ok(t.err(format('insert into public.service_versions (service_id, version_number, status) values (%L, 9, %L)', t.id('svc1'), 'published')) like '%start as drafts%', '7d a version cannot be created already published');
select t.ok((select current_version_id from public.services where id = t.id('svc1')) = t.id('v1'), '7e publishing pointed the service at the version');

insert into public.service_versions (id, service_id, version_number, created_by) values (t.id('v3'), t.id('svc2'), 1, t.id('sAdmin'));
select t.ok(t.err(format('update public.service_versions set status = %L, published_by = %L, approved_by = %L where id = %L', 'published', t.id('sAdmin'), t.id('sRev'), t.id('v3'))) like '%approved before%', '7f a draft cannot skip approval');
update public.service_versions set status = 'approved', approved_by = t.id('sAdmin') where id = t.id('v3');
select t.ok(t.err(format('update public.service_versions set status = %L, published_by = %L where id = %L', 'published', t.id('sAdmin'), t.id('v3'))) like '%different people%', '7g the approver cannot also publish');
select t.ok(t.fails('authenticated', t.id('uRev'), 'aal2', format('update public.service_versions set status = %L, published_by = %L where id = %L', 'published', t.id('sAdmin'), t.id('v3'))) = 'P0001', '7h a signed-in reviewer cannot publish in the admin''s name');
select t.ok(t.rows('authenticated', t.id('uRev'), 'aal2', format('update public.service_versions set status = %L, published_by = %L where id = %L', 'published', t.id('sRev'), t.id('v3'))) = 1, '7i a different person can publish');
select t.ok((select status from public.service_versions where id = t.id('v3')) = 'published', '7j the version is now published');

-- spoofed approval is rejected, honest approval works
insert into public.service_versions (id, service_id, version_number, created_by) values (t.id('v4'), t.id('svc2'), 2, t.id('sAdmin'));
select t.ok(t.fails('authenticated', t.id('uRev'), 'aal2', format('update public.service_versions set status = %L, approved_by = %L where id = %L', 'approved', t.id('sAdmin'), t.id('v4'))) = 'P0001', '7k a reviewer cannot record an approval in someone else''s name');
select t.ok(t.rows('authenticated', t.id('uRev'), 'aal2', format('update public.service_versions set status = %L, approved_by = %L where id = %L', 'approved', t.id('sRev'), t.id('v4'))) = 1, '7l a reviewer can approve in their own name');
update public.service_versions set status = 'published', published_by = t.id('sAdmin') where id = t.id('v4');
select t.ok((select status from public.service_versions where id = t.id('v3')) = 'superseded', '7m publishing a new version supersedes the old one');
select t.ok((select current_version_id from public.services where id = t.id('svc2')) = t.id('v4'), '7n the service now points at the new version');
select t.ok((select count(*) from public.audit_log where entity_type = 'service_versions') >= 4, '7o version changes are written to the audit log');

select t.ok(t.err(format('insert into public.service_translations (service_version_id, language, complete) values (%L, %L, true)', t.id('v3'), 'ha')) like '%translation_complete_needs_review%', '7p a translation cannot be marked complete without a reviewer');

update public.services set verify_by = now() - interval '1 day' where id = t.id('svc1');
select t.ok(t.n('anon', null, null, format('select 1 from public.available_services where id = %L', t.id('svc1'))) = 0, '7q a service past its verify-by date is hidden automatically');
update public.services set verify_by = null, status = 'paused' where id = t.id('svc1');
select t.ok(t.n('anon', null, null, format('select 1 from public.available_services where id = %L', t.id('svc1'))) = 0, '7r a paused service is hidden');
update public.services set status = 'active' where id = t.id('svc1');
select t.ok(t.n('anon', null, null, format('select 1 from public.available_services where id = %L', t.id('svc1'))) = 1, '7s an active, verified service is shown');

-- ===========================================================================
-- 8. Prices: append-only history, admin only, honest strike-through
-- ===========================================================================
select t.ok(t.rows('authenticated', t.id('uAdmin'), 'aal2', format('insert into public.prices (service_id, price_key, list_price_minor, created_by) values (%L, %L, 600000, %L)', t.id('svc2'), 'base', t.id('sAdmin'))) = 1, '8a admin can set a price');
select t.ok(t.fails('authenticated', t.id('uOp1'), 'aal2', format('insert into public.prices (service_id, price_key, list_price_minor, created_by) values (%L, %L, 1, %L)', t.id('svc2'), 'base', t.id('sOp1'))) = '42501', '8b operators cannot set prices');
select t.ok(t.fails('authenticated', t.id('uAdmin'), 'aal2', format('insert into public.prices (service_id, price_key, list_price_minor, created_by) values (%L, %L, 1, %L)', t.id('svc2'), 'base', t.id('sOp1'))) = '42501', '8c a price change must carry the real admin''s id');
select t.ok(t.err(format('update public.prices set list_price_minor = 1 where service_id = %L', t.id('svc1'))) like '%append-only%', '8d price history cannot be edited');
select t.ok(t.err(format('delete from public.prices where service_id = %L', t.id('svc1'))) like '%append-only%', '8e price history cannot be deleted');
select t.ok(t.err(format('insert into public.prices (service_id, list_price_minor, sale_price_minor, sale_label, sale_starts_at, sale_ends_at) values (%L, 500000, 500000, %L, now(), now() + interval %L)', t.id('svc1'), 'x', '1 day')) like '%sale_is_a_discount%', '8f a sale price must be below the list price');
select t.ok(t.err(format('insert into public.prices (service_id, list_price_minor, sale_price_minor) values (%L, 500000, 400000)', t.id('svc1'))) like '%sale_is_complete%', '8g a sale needs a label and an end date');

select t.ok((select on_sale from public.current_prices where service_id = t.id('svc1')) = false, '8h no promotion, no strike-through');
insert into public.prices (service_id, price_key, list_price_minor, sale_price_minor, sale_label, sale_starts_at, sale_ends_at, effective_from, created_by)
  values (t.id('svc1'), 'base', 500000, 350000, 'Launch offer', now() - interval '1 hour', now() + interval '2 days', now() - interval '1 hour', t.id('sAdmin'));
select t.ok((select on_sale and offer_price_minor = 350000 and list_price_minor = 500000 and sale_label = 'Launch offer' from public.current_prices where service_id = t.id('svc1')), '8i an active promotion shows the offer price, the old price and its label');
insert into public.prices (service_id, price_key, list_price_minor, sale_price_minor, sale_label, sale_starts_at, sale_ends_at, effective_from, created_by)
  values (t.id('svc1'), 'base', 500000, 350000, 'Launch offer', now() - interval '5 days', now() - interval '1 minute', now() - interval '1 minute', t.id('sAdmin'));
select t.ok((select not on_sale and offer_price_minor = 500000 and sale_label is null from public.current_prices where service_id = t.id('svc1')), '8j an expired promotion disappears and the standard price returns');
select t.ok((select count(*) from public.audit_log where entity_type = 'prices') >= 4, '8k every price change is audited');

-- ===========================================================================
-- 9. Tickets and money integrity
-- ===========================================================================
select t.ok((select count(*) from public.tickets where reference ~ '^DH-[2-9A-HJKMNP-Z]{5}$') = 5, '9a every ticket has a reference like DH-7K4M2 without look-alike characters');
select t.ok((select count(distinct reference) from public.tickets) = 5, '9b references are unique');
update public.tickets set reference = 'DH-AAAAA' where id = t.id('tkA');
select t.ok((select reference from public.tickets where id = t.id('tkA')) <> 'DH-AAAAA', '9c a reference never changes');
select t.ok(t.err(format('insert into public.tickets (ticket_type) values (%L)', 'service_request')) like '%service_request_has_version%', '9d a service request must pin a service version');
select t.ok((select count(*) from public.payments where reference ~ '^PAY-[2-9A-HJKMNP-Z]{8}$') = 2, '9e payments get a unique payment reference');
select t.ok(t.err(format('update public.payments set status = %L where id = %L', 'paid', t.id('payA'))) like '%money_in_needs_confirmation%', '9f a payment cannot be marked paid without confirmation');
update public.payments set status = 'paid', amount_received_minor = 500000, confirmed_at = now(), confirmed_by = t.id('sOp1'),
       bank_credit_id = (select id from public.bank_credits limit 1) where id = t.id('payA');
select t.ok(t.err(format('update public.payments set bank_credit_id = (select id from public.bank_credits limit 1) where id = %L', t.id('payB'))) like '%unique%', '9g one bank credit can match only one payment');
select t.ok(t.err(format('update public.price_lines set amount_minor = 1 where ticket_id = %L', t.id('tkA'))) like '%append-only%', '9h a frozen quote cannot be edited');
select t.ok(t.err(format('update public.secure_links set use_count = 5 where ticket_id = %L', t.id('tkA'))) like '%link_uses_within_limit%', '9i a secure link cannot be used beyond its limit');
select t.ok(t.err(format('insert into public.ticket_answers (ticket_id, field_key, is_sensitive, value) values (%L, %L, true, %L)', t.id('tkB'), 'bad1', '"plain"')) like '%answer_shape%', '9j a sensitive answer cannot be stored as plain text');
select t.ok(t.err(format('insert into public.ticket_answers (ticket_id, field_key, is_sensitive, value, ciphertext, key_id) values (%L, %L, false, %L, %L, %L)', t.id('tkB'), 'bad2', '"x"', '\x00', 'k1')) like '%answer_shape%', '9k a plain answer cannot carry ciphertext');

-- ===========================================================================
-- 10. Consent and logs are append-only; consent cannot be recorded by staff
-- ===========================================================================
select t.ok(t.fails('authenticated', t.id('uAdmin'), 'aal2', format('insert into public.consents (customer_id, scope, text_version, language, channel) values (%L, %L, %L, %L, %L)', (select customer_id from public.customer_identities where auth_user_id = t.id('uA')), 'marketing', 'v1', 'en', 'website')) = '42501', '10a even an admin cannot insert a consent record from the data API');
select t.ok((select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'consents' and (column_name like '%staff%' or column_name like '%recorded_by%')) = 0, '10b the consent table has no field for a staff member');
select t.ok(t.err('update public.consents set text_version = ''v2''') like '%append-only%', '10c consent records cannot be edited');
select t.ok(t.err('delete from public.consents') like '%append-only%', '10d consent records cannot be deleted');
select t.ok(t.err('delete from public.audit_log') like '%append-only%', '10e the audit log cannot be deleted from');
select t.ok(t.err('update public.audit_log set action = ''x''') like '%append-only%', '10f the audit log cannot be edited');
select t.ok(t.err('update public.ticket_events set event_type = ''x''') like '%append-only%', '10g ticket events cannot be edited');
select t.ok(t.err('update public.acknowledgements set text_version = ''v9''') like '%append-only%', '10h acknowledgements cannot be edited');

-- ===========================================================================
-- 11. Reading sensitive answers is logged and server-only
-- ===========================================================================
select t.ok(not has_function_privilege('authenticated', 'public.read_sensitive_answers(uuid,uuid,text)', 'execute')
        and not has_function_privilege('anon', 'public.read_sensitive_answers(uuid,uuid,text)', 'execute')
        and has_function_privilege('service_role', 'public.read_sensitive_answers(uuid,uuid,text)', 'execute'), '11a only the server layer can call the sensitive read');
select t.ok(t.fails('authenticated', t.id('uAdmin'), 'aal2', format('select * from public.read_sensitive_answers(%L, %L, %L)', t.id('tkA'), t.id('sAdmin'), 'support')) = '42501', '11b an admin signed in through the browser cannot call it');
select t.ok(t.fails('service_role', null, null, format('select * from public.read_sensitive_answers(%L, %L, %L)', t.id('tkA'), t.id('sOp1'), '  ')) = 'P0001', '11c a reason is required');
select t.ok(t.n('service_role', null, null, format('select * from public.read_sensitive_answers(%L, %L, %L)', t.id('tkA'), t.id('sOp1'), 'prepare registration')) = 1, '11d the server layer receives the ciphertext for the sensitive field only');
select t.ok((select count(*) from public.audit_log where action = 'sensitive_read' and entity_id = t.id('tkA') and detail ->> 'reason' = 'prepare registration' and detail -> 'fields' = '["nin"]'::jsonb) = 1, '11e that read was logged with who, why and which fields');

-- ===========================================================================
-- 12. One purge for every ending leaves the minimal business record
-- ===========================================================================
select t.ok(t.fails('authenticated', t.id('uAdmin'), 'aal2', format('select public.purge_ticket(%L)', t.id('tkA'))) = '42501', '12a purge cannot be run from the browser, even by an admin');
create temp table purge_result (r jsonb);
grant all on purge_result to service_role;
select t.rows('service_role', null, null, format('insert into purge_result select public.purge_ticket(%L, %L)', t.id('tkA'), 'customer_confirmed'));
select t.ok((select (r ->> 'answers')::int = 2 from purge_result), '12b the purge removed the ticket''s answers');
select t.ok((select count(*) from public.ticket_answers where ticket_id = t.id('tkA')) = 0, '12c no answers remain, sensitive or not');
select t.ok((select count(*) from public.ticket_events where ticket_id = t.id('tkA')) = 1 and (select event_type from public.ticket_events where ticket_id = t.id('tkA')) = 'purged', '12d the timeline is replaced by a single record that a purge occurred');
select t.ok((select count(*) from public.secure_links where ticket_id = t.id('tkA')) = 0, '12e secure links are gone');
select t.ok((select storage_path is null and original_filename is null and deleted_at is not null and checksum_sha256 = 'abc123' from public.documents where ticket_id = t.id('tkA')), '12f file location and name are cleared; the file fingerprint is kept');
select t.ok((select sender_name is null and amount_expected_minor = 500000 and status = 'paid' from public.payments where id = t.id('payA')), '12g payment amount and status survive; the sender name does not');
select t.ok((select purged_at is not null and summary is null and reference is not null from public.tickets where id = t.id('tkA')), '12h the ticket keeps its reference and is stamped as purged');
select t.ok((select count(*) from public.price_lines where ticket_id = t.id('tkA')) = 1, '12i the quoted price is kept');
select t.ok((select count(*) from public.audit_log where action = 'ticket_purged' and entity_id = t.id('tkA')) = 1, '12j the purge is recorded in the audit log');
select t.ok(t.err('update public.ticket_events set event_type = ''x''') like '%append-only%', '12k events are append-only again once the purge ends');
select t.ok(t.n('authenticated', t.id('uA'), 'aal1', format('select 1 from public.ticket_events where ticket_id = %L', t.id('tkA'))) = 1, '12l the customer still sees that their files were deleted');
select t.ok(t.n('authenticated', t.id('uB'), 'aal1', format('select 1 from public.ticket_answers where ticket_id = %L', t.id('tkB'))) = 0, '12m other customers'' data is untouched (and still private)');
select t.ok((select count(*) from public.ticket_answers where ticket_id = t.id('tkB')) = 2, '12n purging one ticket leaves another ticket''s answers intact');
select t.ok((select (public.purge_ticket(t.id('tkA')) ->> 'already_purged')::boolean), '12o purging twice is safe');

rollback;
\echo 'ALL PHASE 2 ACCESS TESTS PASSED'
