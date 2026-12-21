-- Staff team tests (patch 0013, rewritten for roles only in patch 0017). One transaction, rolled back at the end.
\set ON_ERROR_STOP on
begin;

create schema t;
create function t.id(n text) returns uuid language sql immutable as $$ select md5(n)::uuid $$;
create function t.ok(cond boolean, msg text) returns void language plpgsql as
  $$ begin if cond is not true then raise exception 'FAIL: %', msg; end if; raise notice 'PASS %', msg; end $$;
create function t.proof(p_session uuid) returns text language plpgsql as $$
begin
  return encode(extensions.hmac(p_session::text || ':' || floor(extract(epoch from now()) / 300)::bigint,
                                'test-staff-proof-key-0123456789abcdef', 'sha256'), 'hex');
end $$;
-- One value, as a signed-in staff member (two-step done unless aal says otherwise). 'ERROR: ' and the message on failure.
create function t.staff(uid uuid, q text, aal text default 'aal2') returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal, 'session_id', uid)::text, true);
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
create function t.anon(q text) returns text language plpgsql as $$
declare v text;
begin
  set local role anon;
  execute 'select (' || q || ')::text' into v;
  reset role;
  return v;
exception when others then
  reset role;
  return 'ERROR: ' || sqlerrm;
end $$;

-- The internal helpers are closed to browser roles, so they are called here as the owner, with a staff member's claims set.
create function t.owner(uid uuid, q text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', 'aal2', 'session_id', uid)::text, true);
  perform set_config('request.headers', json_build_object('x-staff-proof', t.proof(uid))::text, true);
  execute 'select (' || q || ')::text' into v;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.headers', '', true);
  return v;
exception when others then
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.headers', '', true);
  return 'ERROR: ' || sqlerrm;
end $$;


-- ===========================================================================
-- Fixtures: two admins, two operators, a reviewer, one service, and requests with different owners
-- ===========================================================================
insert into public.staff_users (id, email, full_name, role) values
  (t.id('sAdmin'),  'admin@staff.test',  'Admin One',    'admin'),
  (t.id('sAdmin2'), 'admin2@staff.test', 'Admin Two',    'admin'),
  (t.id('sOp1'),    'op1@staff.test',    'Operator One', 'operator'),
  (t.id('sOp2'),    'op2@staff.test',    'Operator Two', 'operator'),
  (t.id('sRev'),    'rev@staff.test',    'Reviewer One', 'reviewer');
-- The migration gave nobody an assignment here (these rows are newer), so each is given exactly what the name says.
delete from public.staff_assignments;
insert into public.staff_assignments (staff_id, role) values
  (t.id('sOp1'), 'operator'), (t.id('sOp2'), 'operator'), (t.id('sRev'), 'reviewer');
insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data) values
  (t.id('uAdmin'),  'admin@staff.test',  now(), '{"provider":"google"}'),
  (t.id('uAdmin2'), 'admin2@staff.test', now(), '{"provider":"google"}'),
  (t.id('uOp1'),    'op1@staff.test',    now(), '{"provider":"google"}'),
  (t.id('uOp2'),    'op2@staff.test',    now(), '{"provider":"google"}'),
  (t.id('uRev'),    'rev@staff.test',    now(), '{"provider":"google"}'),
  (t.id('uA'),      'a@cust.test',       now(), '{"provider":"google"}');
insert into public.staff_sessions (session_id, staff_id) select s.auth_user_id, s.id from public.staff_users s where s.auth_user_id is not null;
insert into public.server_secrets (name, value) values ('staff_proof_key', 'test-staff-proof-key-0123456789abcdef') on conflict (name) do update set value = excluded.value;
create function pg_temp.cust(n text) returns uuid language sql as $$ select customer_id from public.customer_identities where auth_user_id = t.id(n) $$;
update public.customers set email = 'a@cust.test', email_verified_at = now() where id = pg_temp.cust('uA');

insert into public.services (id, category_id, slug, service_class, status)
  select t.id('svc'), id, 'team-test', 'remote', 'draft' from public.service_categories where slug = 'cvs-and-letters';
insert into public.service_versions (id, service_id, version_number, created_by, form_schema, pricing_rules, delivery_mode, grace_days) values
  (t.id('v1'), t.id('svc'), 1, t.id('sAdmin'), '{"version":1,"sections":[]}'::jsonb, '{"includedRevisions": 2}'::jsonb, 'attachment', 14);

-- tkA belongs to operator one, tkB to operator two, tkU to nobody. tkP and tkPB are waiting for payment (tkPB belongs to
-- operator two) and tkE is an enquiry with no service.
insert into public.tickets (id, ticket_type, customer_id, service_version_id, status, current_stage, assignee_id, is_test) values
  (t.id('tkA'),  'service_request', pg_temp.cust('uA'), t.id('v1'), 'in_progress',      'paid',    t.id('sOp1'), true),
  (t.id('tkB'),  'service_request', pg_temp.cust('uA'), t.id('v1'), 'in_progress',      'paid',    t.id('sOp2'), true),
  (t.id('tkU'),  'service_request', pg_temp.cust('uA'), t.id('v1'), 'in_progress',      'paid',    null,         true),
  (t.id('tkP'),  'service_request', pg_temp.cust('uA'), t.id('v1'), 'awaiting_payment', 'payment', null,         true),
  (t.id('tkPB'), 'service_request', pg_temp.cust('uA'), t.id('v1'), 'awaiting_payment', 'payment', t.id('sOp2'), true),
  (t.id('tkE'),  'enquiry',         pg_temp.cust('uA'), null,       'awaiting_payment', 'payment', null,         true);
insert into public.payments (id, ticket_id, payment_method_id, amount_expected_minor, status, expires_at, claimed_paid_at, amount_claimed_minor)
  select v.pid, v.tid, m.id, 500000, 'awaiting_confirmation', now() + interval '2 days', now() - interval '1 hour', 500000
    from public.payment_methods m,
         (values (t.id('payP'), t.id('tkP')), (t.id('payPB'), t.id('tkPB')), (t.id('payE'), t.id('tkE'))) v(pid, tid)
   where m.code = 'bank_transfer';
insert into public.bank_credits (id, credited_at, amount_minor, sender_name, bank_reference) values
  (t.id('crP'), now(), 500000, 'Payer P', 'P-1'), (t.id('crPB'), now(), 500000, 'Payer PB', 'PB-1'), (t.id('crE'), now(), 500000, 'Payer E', 'E-1');
insert into public.documents (id, ticket_id, kind, storage_path, original_filename, mime_type, size_bytes, checksum_sha256) values
  (t.id('docU'), t.id('tkU'), 'deliverable', 'tickets/' || t.id('tkU') || '/d1', 'u.pdf', 'application/pdf', 100, repeat('ab', 32)),
  (t.id('docA'), t.id('tkA'), 'deliverable', 'tickets/' || t.id('tkA') || '/d1', 'a.pdf', 'application/pdf', 100, repeat('cd', 32)),
  (t.id('docB'), t.id('tkB'), 'deliverable', 'tickets/' || t.id('tkB') || '/d1', 'b.pdf', 'application/pdf', 100, repeat('ef', 32));
insert into public.deletion_tasks (ticket_id, assigned_staff_id, due_at, status) values
  (t.id('tkA'), t.id('sOp1'), now() + interval '1 day', 'open'),
  (t.id('tkB'), t.id('sOp2'), now() + interval '1 day', 'open');

do $$
declare v text; n int; r record; tk_a text; tk_b text; tk_u text; newid uuid;
begin
  select reference into tk_a from public.tickets where id = t.id('tkA');
  select reference into tk_b from public.tickets where id = t.id('tkB');
  select reference into tk_u from public.tickets where id = t.id('tkU');

  -- ===================================================================================================================
  -- 0. What is open to whom
  -- ===================================================================================================================
  perform t.ok((select relrowsecurity from pg_class where oid = 'public.staff_assignments'::regclass), 'TS-0a row-level security is on for staff assignments');
  perform t.ok(not has_table_privilege('authenticated', 'public.staff_assignments', 'select') and not has_table_privilege('authenticated', 'public.staff_assignments', 'insert')
               and not has_table_privilege('anon', 'public.staff_assignments', 'select'), 'TS-0b browser roles cannot read or write assignments directly');
  for r in select unnest(array['staff_team()', 'staff_register(text, text, boolean, jsonb, text[])', 'staff_update_access(uuid, text, boolean, jsonb, text[])',
                               'staff_set_active(uuid, boolean)', 'staff_note_welcome(uuid, boolean, text)', 'staff_my_access()']) as sig loop
    if has_function_privilege('anon', 'public.' || r.sig, 'execute') then raise exception 'FAIL: anon can run %', r.sig; end if;
    if not has_function_privilege('authenticated', 'public.' || r.sig, 'execute') then raise exception 'FAIL: signed-in staff cannot run %', r.sig; end if;
  end loop;
  for r in select unnest(array['require_team_admin()', 'team_parse_access(jsonb)', 'team_clean_languages(text[])', 'team_release_work(uuid)']) as sig loop
    if has_function_privilege('anon', 'public.' || r.sig, 'execute') or has_function_privilege('authenticated', 'public.' || r.sig, 'execute') then
      raise exception 'FAIL: internal helper % is callable from a browser role', r.sig;
    end if;
  end loop;
  perform t.ok(true, 'TS-0c the admin functions are open to signed-in staff only, and the helpers to nobody outside the database');

  -- ===================================================================================================================
  -- 1. The role summary follows the assignments
  -- ===================================================================================================================
  perform t.ok((select role from public.staff_users where id = t.id('sOp1')) = 'operator' and (select role from public.staff_users where id = t.id('sRev')) = 'reviewer',
               'TS-1a an operator assignment makes the summary role operator, and a reviewer-only person is a reviewer');
  insert into public.staff_assignments (staff_id, role) values (t.id('sRev'), 'operator');
  perform t.ok((select role from public.staff_users where id = t.id('sRev')) = 'operator', 'TS-1b adding an operator assignment makes a reviewer an operator');
  delete from public.staff_assignments where staff_id = t.id('sRev') and role = 'operator';
  perform t.ok((select role from public.staff_users where id = t.id('sRev')) = 'reviewer', 'TS-1c removing the last operator assignment makes them a reviewer again');
  perform t.ok((select role from public.staff_users where id = t.id('sAdmin')) = 'admin', 'TS-1d an admin is never changed by assignments');
  insert into public.staff_assignments (staff_id, role) values (t.id('sAdmin2'), 'operator');
  perform t.ok((select role from public.staff_users where id = t.id('sAdmin2')) = 'admin', 'TS-1e even an assignment added to an admin by hand leaves them an admin');
  delete from public.staff_assignments where staff_id = t.id('sAdmin2');
  perform t.ok((select role from public.staff_users where id = t.id('sAdmin2')) = 'admin', 'TS-1f and removing it does too');

  -- ===================================================================================================================
  -- 2. Only an admin, with two-step verification, can manage staff
  -- ===================================================================================================================
  for r in select * from (values
      ('operator', t.id('uOp1')), ('reviewer', t.id('uRev'))) x(label, uid) loop
    v := t.staff(r.uid, '(select count(*) from public.staff_team())');
    perform t.ok(v like '%team: not_allowed', 'TS-2a a ' || r.label || ' cannot list the team (' || v || ')');
    v := t.staff(r.uid, $q$(select out_staff_id from public.staff_register('x@y.test', 'Xx Yy', false, '["operator"]'::jsonb, null))$q$);
    perform t.ok(v like '%team: not_allowed', 'TS-2b a ' || r.label || ' cannot register staff');
    v := t.staff(r.uid, format('(select out_staff_id from public.staff_set_active(%L, false))', t.id('sOp2')));
    perform t.ok(v like '%team: not_allowed', 'TS-2c a ' || r.label || ' cannot deactivate staff');
    v := t.staff(r.uid, format('public.staff_note_welcome(%L, true, null)', t.id('sOp2')));
    perform t.ok(v like '%team: not_allowed', 'TS-2d a ' || r.label || ' cannot record a welcome email');
  end loop;
  v := t.staff(t.id('uAdmin'), '(select count(*) from public.staff_team())', 'aal1');
  perform t.ok(v like 'ERROR%', 'TS-2e an admin without the second step is refused (' || v || ')');
  v := t.anon('(select count(*) from public.staff_team())');
  perform t.ok(v like 'ERROR: permission denied%', 'TS-2f a visitor cannot call it at all');
  v := t.staff(t.id('uAdmin'), '(select count(*) from public.staff_team())');
  perform t.ok(v = '5', 'TS-2g an admin sees all five people (' || v || ')');
  v := t.staff(t.id('uAdmin'), $q$(select out_is_self::text || out_is_admin::text from public.staff_team() where out_email = 'admin@staff.test')$q$);
  perform t.ok(v = 'truetrue', 'TS-2h the list marks which row is the caller');
  v := t.staff(t.id('uAdmin'), $q$(select out_access::text from public.staff_team() where out_email = 'op1@staff.test')$q$);
  perform t.ok(v = '["operator"]', 'TS-2i a person''s access is listed as plain roles (' || v || ')');

  -- ===================================================================================================================
  -- 3. Registering staff
  -- ===================================================================================================================
  v := t.staff(t.id('uAdmin'), $q$(select out_staff_id from public.staff_register('nobody', 'Ada Obi', false, '["operator"]'::jsonb, null))$q$);
  perform t.ok(v like '%staff_register: invalid_email', 'TS-3a an address without an @ is refused');
  v := t.staff(t.id('uAdmin'), $q$(select out_staff_id from public.staff_register('a@b.test', 'A', false, '["operator"]'::jsonb, null))$q$);
  perform t.ok(v like '%staff_register: invalid_name', 'TS-3b a one-letter name is refused');
  v := t.staff(t.id('uAdmin'), $q$(select out_staff_id from public.staff_register('a@b.test', 'Ada Obi', false, '[]'::jsonb, null))$q$);
  perform t.ok(v like '%staff_register: needs_access', 'TS-3c a non-admin with no access is refused');
  v := t.staff(t.id('uAdmin'), $q$(select out_staff_id from public.staff_register('a@b.test', 'Ada Obi', true, '["operator"]'::jsonb, null))$q$);
  perform t.ok(v like '%staff_register: admin_has_all_access', 'TS-3d an admin cannot also be given roles');
  v := t.staff(t.id('uAdmin'), $q$(select out_staff_id from public.staff_register('a@b.test', 'Ada Obi', false, '["admin"]'::jsonb, null))$q$);
  perform t.ok(v like '%team: invalid_access', 'TS-3e a role other than operator or reviewer is refused');
  v := t.staff(t.id('uAdmin'), $q$(select out_staff_id from public.staff_register('a@b.test', 'Ada Obi', false, '[{"role":"operator","door":1}]'::jsonb, null))$q$);
  perform t.ok(v like '%team: invalid_access', 'TS-3f the old role-and-door pairs are refused: a role has no door any more');
  v := t.staff(t.id('uAdmin'), $q$(select out_staff_id from public.staff_register('a@b.test', 'Ada Obi', false, '[1]'::jsonb, null))$q$);
  perform t.ok(v like '%team: invalid_access', 'TS-3g a role given as a number is refused');
  v := t.staff(t.id('uAdmin'), $q$(select out_staff_id from public.staff_register('a@b.test', 'Ada Obi', false, '["operator","reviewer","operator","reviewer","operator"]'::jsonb, null))$q$);
  perform t.ok(v like '%team: invalid_access', 'TS-3h a list of more than four entries is refused');
  v := t.staff(t.id('uAdmin'), $q$(select out_staff_id from public.staff_register('a@b.test', 'Ada Obi', false, '"operator"'::jsonb, null))$q$);
  perform t.ok(v like '%team: invalid_access', 'TS-3i access that is not a list is refused');
  v := t.staff(t.id('uAdmin'), $q$(select out_staff_id from public.staff_register('a@b.test', 'Ada Obi', false, '["operator"]'::jsonb, array['en','fr']))$q$);
  perform t.ok(v like '%team: invalid_languages', 'TS-3j a language the platform does not serve is refused');
  v := t.staff(t.id('uAdmin'), $q$(select out_staff_id from public.staff_register('OP1@staff.test', 'Ada Obi', false, '["operator"]'::jsonb, null))$q$);
  perform t.ok(v like '%staff_register: already_registered', 'TS-3k an address that is already staff is refused, whatever its case');
  v := t.staff(t.id('uAdmin'), $q$(select out_staff_id from public.staff_register('a@cust.test', 'Ada Obi', false, '["operator"]'::jsonb, null))$q$);
  perform t.ok(v like '%staff_register: email_is_customer', 'TS-3l an address that already has a customer account is refused');
  select count(*) into n from public.staff_users where email in ('nobody', 'a@b.test');
  perform t.ok(n = 0, 'TS-3m none of the refused attempts left a row behind');

  v := t.staff(t.id('uAdmin'), $q$(select out_staff_id from public.staff_register('  New.Person@Example.TEST ', '  Ngozi    Eze ', false,
        '["operator","reviewer","operator"]'::jsonb, array['yo','en','yo']))$q$);
  perform t.ok(v ~ '^[0-9a-f-]{36}$', 'TS-3n a valid registration succeeds (' || v || ')');
  newid := v::uuid;
  select email, full_name, role, languages, invited_by, active, welcome_sent_at, welcome_error into r from public.staff_users where id = newid;
  perform t.ok(r.email = 'new.person@example.test' and r.full_name = 'Ngozi Eze', 'TS-3o the address is lowercased and trimmed, and the name is tidied');
  perform t.ok(r.role = 'operator' and r.languages = array['en', 'yo'] and r.invited_by = t.id('sAdmin') and r.active, 'TS-3p holding an operator role makes the summary role operator, languages are de-duplicated, and the inviter is recorded');
  perform t.ok(r.welcome_sent_at is null and r.welcome_error is null, 'TS-3q no welcome email is recorded yet');
  select count(*) into n from public.staff_assignments where staff_id = newid;
  perform t.ok(n = 2 and exists (select 1 from public.staff_assignments where staff_id = newid and role = 'operator')
               and exists (select 1 from public.staff_assignments where staff_id = newid and role = 'reviewer')
               and (select assigned_by from public.staff_assignments where staff_id = newid limit 1) = t.id('sAdmin'), 'TS-3r the two distinct assignments were stored, with the admin as assigner');
  perform t.ok((select count(*) from public.audit_log where action = 'register staff' and entity_id = newid and actor_id = t.id('sAdmin')) = 1, 'TS-3s the registration is audited');

  -- The person then signs in for the first time: the account links to the staff record and gets no customer profile.
  insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data) values (t.id('uNew'), 'new.person@example.test', now(), '{"provider":"google"}');
  perform t.ok((select auth_user_id from public.staff_users where id = newid) = t.id('uNew')
               and not exists (select 1 from public.customers c where lower(c.email) = 'new.person@example.test'), 'TS-3t on first sign-in the account links to the staff record and no customer profile is made');
  insert into public.staff_sessions (session_id, staff_id) values (t.id('uNew'), newid);

  v := t.staff(t.id('uAdmin'), $q$(select out_is_admin::text || out_access::text from public.staff_register('second.admin@example.test', 'Second Admin', true, '[]'::jsonb, null))$q$);
  perform t.ok(v = 'true[]', 'TS-3u an admin can be registered, with no assignments (' || v || ')');
  perform t.ok((select role from public.staff_users where email = 'second.admin@example.test') = 'admin', 'TS-3v and holds the admin role');

  -- ===================================================================================================================
  -- 4. What each person holds
  -- ===================================================================================================================
  v := t.staff(t.id('uNew'), $q$(select string_agg(out_role, ',') from public.staff_my_access())$q$);
  perform t.ok(v = 'operator,reviewer', 'TS-4a a person sees their own roles (' || v || ')');
  v := t.staff(t.id('uAdmin'), '(select count(*) from public.staff_my_access())');
  perform t.ok(v = '0', 'TS-4b an admin has no rows, because an admin holds everything');
  v := t.anon('(select count(*) from public.staff_my_access())');
  perform t.ok(v like 'ERROR: permission denied%', 'TS-4c a visitor cannot ask');
  v := t.staff(t.id('uA'), '(select count(*) from public.staff_my_access())');
  perform t.ok(v like '%team: not_allowed', 'TS-4d a signed-in customer, who is not staff, cannot ask either (' || v || ')');

  -- ===================================================================================================================
  -- 5. Welcome email record
  -- ===================================================================================================================
  v := t.staff(t.id('uAdmin'), format('public.staff_note_welcome(%L, false, %L)', newid, repeat('x', 300)));
  perform t.ok(v is null or v = '', 'TS-5a a failed send can be recorded');
  perform t.ok((select length(welcome_error) from public.staff_users where id = newid) = 100 and (select welcome_sent_at from public.staff_users where id = newid) is null, 'TS-5b the error code is cut to 100 characters and no sent time is set');
  perform t.staff(t.id('uAdmin'), format('public.staff_note_welcome(%L, true, null)', newid));
  perform t.ok((select welcome_sent_at from public.staff_users where id = newid) is not null and (select welcome_error from public.staff_users where id = newid) is null, 'TS-5c a successful send sets the time and clears the error');
  perform t.staff(t.id('uAdmin'), format('public.staff_note_welcome(%L, false, ''resend:rate_limited'')', newid));
  perform t.ok((select welcome_sent_at from public.staff_users where id = newid) is not null and (select welcome_error from public.staff_users where id = newid) = 'resend:rate_limited', 'TS-5d a later failed resend keeps the time of the earlier success');
  v := t.staff(t.id('uAdmin'), format('public.staff_note_welcome(%L, true, null)', gen_random_uuid()));
  perform t.ok(v like '%staff_note_welcome: not_found', 'TS-5e an unknown person is reported');

  -- ===================================================================================================================
  -- 6. Ownership: an operator works on what is unassigned or theirs, and on nothing that belongs to someone else
  -- ===================================================================================================================
  -- Queues
  v := t.staff(t.id('uOp1'), $q$(select string_agg(ticket_reference, ',' order by ticket_reference) from public.staff_work_queue())$q$);
  perform t.ok(v = (select string_agg(x, ',' order by x) from unnest(array[tk_a, tk_u]) x), 'TS-6a operator one sees their own request and the unassigned one, not operator two''s (' || coalesce(v, 'none') || ')');
  v := t.staff(t.id('uOp2'), $q$(select string_agg(ticket_reference, ',' order by ticket_reference) from public.staff_work_queue())$q$);
  perform t.ok(v = (select string_agg(x, ',' order by x) from unnest(array[tk_b, tk_u]) x), 'TS-6b operator two sees theirs and the unassigned one');
  v := t.staff(t.id('uAdmin'), '(select count(*) from public.staff_work_queue())');
  perform t.ok(v = '3', 'TS-6c an admin sees all the work (' || v || ')');
  v := t.staff(t.id('uRev'), '(select count(*) from public.staff_work_queue())');
  perform t.ok(v like '%workflow: not_allowed', 'TS-6d a reviewer has no work queue');
  v := t.staff(t.id('uOp1'), '(select count(*) from public.staff_payment_queue())');
  perform t.ok(v = '3', 'TS-6e the payment queue lists every payment waiting for an operator, whoever the request belongs to (' || v || ')');
  v := t.staff(t.id('uAdmin'), '(select count(*) from public.staff_payment_queue())');
  perform t.ok(v = '3', 'TS-6g an admin sees every payment (' || v || ')');

  -- Reading a ticket
  v := t.staff(t.id('uOp2'), format('public.staff_ticket_detail(%L)', tk_a));
  perform t.ok(v like '%workflow: not_your_ticket', 'TS-6h an operator cannot open a request that belongs to someone else (' || left(v, 60) || ')');
  v := t.staff(t.id('uOp1'), format('(public.staff_ticket_detail(%L) -> ''ticket'' ->> ''reference'')', tk_u));
  perform t.ok(v = tk_u, 'TS-6i and can open an unassigned one');
  v := t.staff(t.id('uAdmin'), format('(public.staff_ticket_detail(%L) -> ''ticket'' ->> ''reference'')', tk_b));
  perform t.ok(v = tk_b, 'TS-6j and an admin can open any');

  -- Direct table reads follow the same lock
  v := t.staff(t.id('uOp1'), format('public.staff_ticket_access(%L)', t.id('tkA')));
  perform t.ok(v = 'true', 'TS-6m an operator may read the rows of their own ticket');
  v := t.staff(t.id('uOp2'), format('public.staff_ticket_access(%L)', t.id('tkB')));
  perform t.ok(v = 'true', 'TS-6n and so may the other operator, of theirs');
  v := t.staff(t.id('uOp1'), format('public.staff_ticket_access(%L)', t.id('tkB')));
  perform t.ok(v = 'false', 'TS-6o but not those of a ticket assigned to someone else');
  v := t.staff(t.id('uOp1'), format('public.staff_ticket_access(%L)', t.id('tkU')));
  perform t.ok(v = 'false', 'TS-6p nor of an unassigned one: rows open only once it is theirs');
  v := t.staff(t.id('uAdmin'), format('public.staff_ticket_access(%L)', t.id('tkB')));
  perform t.ok(v = 'true', 'TS-6q an admin may read any');
  v := t.staff(t.id('uRev'), format('public.staff_ticket_access(%L)', t.id('tkA')));
  perform t.ok(v = 'false', 'TS-6r and a reviewer none');

  -- Payments
  v := t.staff(t.id('uOp1'), format('(select out_status from public.confirm_payment(%L, %L))', t.id('payPB'), t.id('crPB')));
  perform t.ok(v like '%confirm_payment: not_your_ticket', 'TS-6s an operator cannot confirm a payment on someone else''s request (' || v || ')');
  perform t.ok((select status from public.payments where id = t.id('payPB')) = 'awaiting_confirmation' and (select status from public.tickets where id = t.id('tkPB')) = 'awaiting_payment', 'TS-6t the refused confirmation changed nothing');
  v := t.staff(t.id('uOp1'), format('(select out_status from public.confirm_payment(%L, %L))', t.id('payP'), t.id('crP')));
  perform t.ok(v = 'paid' and (select assignee_id from public.tickets where id = t.id('tkP')) = t.id('sOp1'), 'TS-6u an operator can confirm one on an unassigned request, and it becomes theirs (' || v || ')');
  v := t.staff(t.id('uOp2'), format('(select out_status from public.confirm_payment(%L, %L))', t.id('payE'), t.id('crE')));
  perform t.ok(v = 'paid', 'TS-6v any operator can confirm a payment on an enquiry that has no service yet (' || v || ')');
  v := t.staff(t.id('uAdmin'), format('(select out_status from public.confirm_payment(%L, %L))', t.id('payPB'), t.id('crPB')));
  perform t.ok(v = 'paid', 'TS-6w an admin can confirm any payment');

  update public.payments set status = 'expired' where id = t.id('payP');
  update public.tickets set status = 'expired', purge_due_at = now() + interval '1 day', assignee_id = t.id('sOp1') where id = t.id('tkP');
  v := t.staff(t.id('uOp2'), format('public.reopen_payment(%L, ''Customer rang us'')', t.id('payP')));
  perform t.ok(v like '%reopen_payment: not_your_ticket', 'TS-6x an operator cannot reopen a payment on someone else''s request');
  v := t.staff(t.id('uOp1'), format('public.reopen_payment(%L, ''Customer rang us'')', t.id('payP')));
  perform t.ok(v not like 'ERROR%', 'TS-6y the owner can');

  -- Money in: confirm_topup
  update public.payments set status = 'underpaid', amount_received_minor = 100000, confirmed_at = now(), settle_by = now() + interval '2 days' where id = t.id('payPB');
  insert into public.bank_credits (id, credited_at, amount_minor, sender_name, bank_reference) values (t.id('crTop'), now(), 400000, 'Payer PB', 'PB-2');
  v := t.staff(t.id('uOp1'), format('(select out_status from public.confirm_topup(%L, %L))', t.id('payPB'), t.id('crTop')));
  perform t.ok(v like '%confirm_topup: not_your_ticket', 'TS-6z an operator cannot confirm a top-up on someone else''s request');

  -- Files, delivery and deletion on a request that belongs to someone else
  v := t.staff(t.id('uOp2'), format('(select out_storage_path from public.authorize_file_download(%L))', t.id('docA')));
  perform t.ok(v like '%workflow: not_your_ticket', 'TS-6aa an operator cannot download another operator''s file');
  v := t.staff(t.id('uOp2'), format('(select count(*) from public.authorize_file_download(%L))', t.id('docU')));
  perform t.ok(v = '1', 'TS-6ab but can download one on an unassigned request');
  v := t.staff(t.id('uOp2'), format('public.remove_deliverable(%L)', t.id('docA')));
  perform t.ok(v like '%workflow: not_your_ticket', 'TS-6ac an operator cannot remove another operator''s deliverable');
  v := t.staff(t.id('uOp2'), format('public.register_deliverable(%L, %L, ''x.pdf'', ''application/pdf'', 100, %L)', t.id('tkA'), 'tickets/' || t.id('tkA') || '/new1', repeat('ab', 32)));
  perform t.ok(v like '%workflow: not_your_ticket', 'TS-6ad nor add a deliverable to it');
  v := t.staff(t.id('uOp2'), format('(select out_delivery_id from public.begin_delivery(%L))', t.id('tkA')));
  perform t.ok(v like '%workflow: not_your_ticket', 'TS-6ae nor begin its delivery');
  v := t.staff(t.id('uOp2'), format('public.attest_deletion(%L, ''done'')', (select id from public.deletion_tasks where ticket_id = t.id('tkA'))));
  perform t.ok(v like '%workflow: not_your_ticket', 'TS-6af nor attest the deletion task of another operator''s request (' || coalesce(v, 'null') || ')');
  perform t.ok((select count(*) from public.documents where ticket_id = t.id('tkA') and storage_path is not null) = 1, 'TS-6ag the refused calls changed nothing');

  -- ===================================================================================================================
  -- 7. Changing access
  -- ===================================================================================================================
  v := t.staff(t.id('uAdmin'), format('(select out_staff_id from public.staff_update_access(%L, ''Self'', true, ''[]''::jsonb, null))', t.id('sAdmin')));
  perform t.ok(v like '%staff_update: cannot_change_self', 'TS-7a an admin cannot change their own record');
  v := t.staff(t.id('uAdmin'), format('(select out_staff_id from public.staff_update_access(%L, ''Nobody Here'', false, ''["operator"]''::jsonb, null))', gen_random_uuid()));
  perform t.ok(v like '%staff_update: not_found', 'TS-7b an unknown person is reported');
  v := t.staff(t.id('uAdmin'), format('(select out_staff_id from public.staff_update_access(%L, ''Operator One'', false, ''[]''::jsonb, null))', t.id('sOp1')));
  perform t.ok(v like '%staff_update: needs_access', 'TS-7c taking away all access is refused: deactivate instead');
  v := t.staff(t.id('uAdmin'), format('(select out_staff_id from public.staff_update_access(%L, ''X'', false, ''["operator"]''::jsonb, null))', t.id('sOp1')));
  perform t.ok(v like '%staff_update: invalid_name', 'TS-7d a bad name is refused');
  v := t.staff(t.id('uAdmin'), format('(select out_staff_id from public.staff_update_access(%L, ''Operator One'', false, ''[{"role":"operator","door":1}]''::jsonb, null))', t.id('sOp1')));
  perform t.ok(v like '%team: invalid_access', 'TS-7e the old role-and-door pairs are refused here too');

  -- Give operator one more open work, then take the operator role away from them.
  update public.tickets set assignee_id = t.id('sOp1') where id = t.id('tkU');
  v := t.staff(t.id('uAdmin'), format('(select out_released::text || out_access_changed::text from public.staff_update_access(%L, ''Operator One'', false, ''["reviewer"]''::jsonb, null))', t.id('sOp1')));
  perform t.ok(v = '2true', 'TS-7f taking the operator role away hands back their two open requests (' || v || ')');
  perform t.ok((select count(*) from public.tickets where assignee_id = t.id('sOp1') and status in ('in_progress', 'delivered')) = 0, 'TS-7g none of their open work is left with them');
  perform t.ok((select assigned_staff_id from public.deletion_tasks where ticket_id = t.id('tkA')) is null, 'TS-7h and the deletion task of a released request is released too');
  perform t.ok((select assignee_id from public.tickets where id = t.id('tkB')) = t.id('sOp2'), 'TS-7i other people''s requests are untouched');
  v := t.staff(t.id('uOp1'), '(select count(*) from public.staff_work_queue())');
  perform t.ok(v like '%workflow: not_allowed', 'TS-7j they now have no work queue (' || v || ')');
  perform t.ok((select role from public.staff_users where id = t.id('sOp1')) = 'reviewer', 'TS-7k and the summary role is reviewer');
  perform t.ok((select count(*) from public.audit_log where action = 'update staff access' and entity_id = t.id('sOp1')
                  and (detail ->> 'released_requests')::int = 2 and detail -> 'before' = '["operator"]'::jsonb and detail -> 'after' = '["reviewer"]'::jsonb) = 1, 'TS-7l the change is audited with before, after and the count released');
  v := t.staff(t.id('uAdmin'), format('(select out_access_changed::text from public.staff_update_access(%L, ''Operator One Renamed'', false, ''["reviewer"]''::jsonb, array[''en'', ''ha'']))', t.id('sOp1')));
  perform t.ok(v = 'false' and (select full_name from public.staff_users where id = t.id('sOp1')) = 'Operator One Renamed' and (select languages from public.staff_users where id = t.id('sOp1')) = array['en', 'ha'],
               'TS-7m changing only a name or language is not reported as an access change');

  -- Reviewer to operator, operator to admin, admin to staff
  v := t.staff(t.id('uAdmin'), format('(select out_access::text from public.staff_update_access(%L, ''Reviewer One'', false, ''["reviewer","operator"]''::jsonb, null))', t.id('sRev')));
  perform t.ok(v = '["operator", "reviewer"]' and (select role from public.staff_users where id = t.id('sRev')) = 'operator', 'TS-7n giving a reviewer the operator role makes them an operator (' || v || ')');
  v := t.staff(t.id('uAdmin'), format('(select out_is_admin::text from public.staff_update_access(%L, ''Reviewer One'', true, ''[]''::jsonb, null))', t.id('sRev')));
  perform t.ok(v = 'true' and (select role from public.staff_users where id = t.id('sRev')) = 'admin' and (select count(*) from public.staff_assignments where staff_id = t.id('sRev')) = 0, 'TS-7o promoting to admin clears their assignments');
  v := t.staff(t.id('uAdmin'), format('(select out_is_admin::text from public.staff_update_access(%L, ''Reviewer One'', false, ''["reviewer"]''::jsonb, null))', t.id('sRev')));
  perform t.ok(v = 'false' and (select role from public.staff_users where id = t.id('sRev')) = 'reviewer', 'TS-7p demoting an admin needs access, and gives it');

  -- An admin can demote another admin (the caller is always an admin who remains), and the person demoted needs access.
  v := t.staff(t.id('uAdmin'), format('(select out_staff_id from public.staff_update_access(%L, ''Admin Two'', false, ''[]''::jsonb, null))', t.id('sAdmin2')));
  perform t.ok(v like '%staff_update: needs_access', 'TS-7q demoting an admin without giving them access is refused');
  v := t.staff(t.id('uAdmin'), format('(select out_staff_id from public.staff_update_access(%L, ''Admin Two'', false, ''["reviewer"]''::jsonb, null))', t.id('sAdmin2')));
  perform t.ok(v ~ '^[0-9a-f-]{36}$' and (select role from public.staff_users where id = t.id('sAdmin2')) = 'reviewer', 'TS-7r an admin can be demoted by another admin (' || v || ')');
  v := t.staff(t.id('uAdmin2'), '(select count(*) from public.staff_team())');
  perform t.ok(v like '%team: not_allowed', 'TS-7s and then has no admin powers');

  -- Keeping the operator role keeps the work; losing it hands back open work only, never a request still awaiting payment.
  update public.tickets set assignee_id = t.id('sOp2'), status = 'in_progress' where id in (t.id('tkB'), t.id('tkU'));
  update public.tickets set assignee_id = t.id('sOp2'), status = 'awaiting_payment' where id = t.id('tkPB');
  update public.tickets set assignee_id = null where id = t.id('tkE');   -- the enquiry whose payment operator two confirmed earlier
  v := t.staff(t.id('uAdmin'), format('(select out_released::text from public.staff_update_access(%L, ''Operator Two'', false, ''["operator","reviewer"]''::jsonb, null))', t.id('sOp2')));
  perform t.ok(v = '0' and (select count(*) from public.tickets where assignee_id = t.id('sOp2')) = 3, 'TS-7t adding a role to an operator hands nothing back (' || v || ')');
  v := t.staff(t.id('uAdmin'), format('(select out_released::text from public.staff_update_access(%L, ''Operator Two'', false, ''["reviewer"]''::jsonb, null))', t.id('sOp2')));
  perform t.ok(v = '2', 'TS-7u losing the operator role hands back their two open requests but not the one still awaiting payment (' || v || ')');
  perform t.ok((select assignee_id from public.tickets where id = t.id('tkPB')) = t.id('sOp2'), 'TS-7v which stays assigned');
  perform t.staff(t.id('uAdmin'), format('(select out_staff_id from public.staff_update_access(%L, ''Operator Two'', false, ''["operator"]''::jsonb, null))', t.id('sOp2')));

  -- ===================================================================================================================
  -- 8. Deactivating
  -- ===================================================================================================================
  update public.tickets set assignee_id = t.id('sOp2'), status = 'in_progress' where id in (t.id('tkB'), t.id('tkU'));
  v := t.staff(t.id('uAdmin'), format('(select out_released::text from public.staff_set_active(%L, false))', t.id('sOp2')));
  perform t.ok(v = '2', 'TS-8a deactivating a person hands back all their open requests (' || v || ')');
  perform t.ok(not (select active from public.staff_users where id = t.id('sOp2')) and (select count(*) from public.staff_sessions where staff_id = t.id('sOp2')) = 0, 'TS-8b they are inactive and their live session is gone, so they are signed out at once');
  v := t.staff(t.id('uOp2'), '(select count(*) from public.staff_work_queue())');
  perform t.ok(v like 'ERROR%', 'TS-8c a deactivated person can call nothing (' || v || ')');
  v := t.staff(t.id('uAdmin'), format('(select out_active::text from public.staff_set_active(%L, true))', t.id('sOp2')));
  perform t.ok(v = 'true' and (select active from public.staff_users where id = t.id('sOp2')), 'TS-8d and can be reactivated');
  v := t.staff(t.id('uOp2'), '(select count(*) from public.staff_work_queue())');
  perform t.ok(v like 'ERROR%', 'TS-8e but has no live session until they sign in again, so the screens refuse them still (' || v || ')');
  v := t.staff(t.id('uAdmin'), format('(select out_active::text from public.staff_set_active(%L, false))', t.id('sAdmin')));
  perform t.ok(v like '%staff_set_active: cannot_change_self', 'TS-8f an admin cannot deactivate themselves');
  v := t.staff(t.id('uAdmin'), format('(select out_active::text from public.staff_set_active(%L, null))', t.id('sOp2')));
  perform t.ok(v like '%staff_set_active: invalid_request', 'TS-8g a missing choice is refused');
  v := t.staff(t.id('uAdmin'), format('(select out_active::text from public.staff_set_active(%L, false))', gen_random_uuid()));
  perform t.ok(v like '%staff_set_active: not_found', 'TS-8h an unknown person is reported');
  v := t.staff(t.id('uAdmin'), $q$(select out_active::text from public.staff_set_active((select id from public.staff_users where email = 'second.admin@example.test'), false))$q$);
  perform t.ok(v = 'false', 'TS-8i an admin can deactivate another admin');

  -- ===================================================================================================================
  -- 9. The log
  -- ===================================================================================================================
  perform t.ok((select count(*) from public.applied_migrations where filename = '20261211000100_staff_team_and_doors.sql') = 1, 'TS-9a the migration of patch 0013 logged itself');
  perform t.ok((select count(*) from public.applied_migrations where filename = '20261220000100_remove_door_model.sql') = 1, 'TS-9b and so did the one that removed the door model');
  perform t.ok((select count(*) from public.audit_log where action in ('deactivate staff', 'reactivate staff') and entity_id = t.id('sOp2')) = 2, 'TS-9c deactivation and reactivation are both audited');

  -- ===================================================================================================================
  -- 10. The door model is gone
  -- ===================================================================================================================
  perform t.ok(not exists (select 1 from information_schema.columns where table_schema = 'public' and column_name = 'door'), 'TS-10a no table or view in the public schema has a door column any more');
  perform t.ok(to_regprocedure('public.ticket_door(uuid)') is null and to_regprocedure('public.staff_serves_door(smallint)') is null
               and to_regprocedure('public.team_release_work(uuid, smallint)') is null, 'TS-10b the door lock functions are gone');
  perform t.ok(not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and (p.prosrc ilike '%staff_serves_door%' or p.prosrc ilike '%ticket_door%' or p.prosrc ilike '%wrong_door%')),
               'TS-10c no function in the database still mentions the door lock');
  begin
    insert into public.staff_assignments (staff_id, role) values (t.id('sOp2'), 'operator');
    raise exception 'FAIL: a second row for the same person and role was accepted';
  exception when unique_violation then
    perform t.ok(true, 'TS-10d a person holds a role once: a second row for it is refused');
  end;
  for r in select unnest(array['available_services', 'published_service_versions', 'published_service_translations', 'current_prices']) as vname loop
    if not has_table_privilege('anon', 'public.' || r.vname, 'select') or not has_table_privilege('authenticated', 'public.' || r.vname, 'select') then raise exception 'FAIL: % is not readable by visitors', r.vname; end if;
    if has_table_privilege('anon', 'public.' || r.vname, 'insert') or has_table_privilege('authenticated', 'public.' || r.vname, 'update') then raise exception 'FAIL: % can be written by a browser role', r.vname; end if;
  end loop;
  perform t.ok(not has_table_privilege('anon', 'public.current_prices_all', 'select') and not has_table_privilege('authenticated', 'public.current_prices_all', 'select'), 'TS-10e the four public views are readable by visitors and current_prices_all stays closed');
  perform t.ok(t.anon('(select count(*) from public.available_services)') !~ '^ERROR', 'TS-10f the recreated catalogue views answer a visitor');
  perform t.ok((select (reloptions)::text from pg_class where oid = 'public.available_services'::regclass) like '%security_invoker=false%', 'TS-10g and still run with their owner''s rights, as before');

  raise notice 'ALL STAFF TEAM TESTS PASSED';
end $$;

rollback;
