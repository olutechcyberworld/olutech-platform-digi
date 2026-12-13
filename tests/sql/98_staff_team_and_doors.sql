-- Staff team and door tests (patch 0013). One transaction, rolled back at the end.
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
-- Fixtures: two admins, a cafe operator, a research operator, a research reviewer
-- ===========================================================================
insert into public.staff_users (id, email, full_name, role) values
  (t.id('sAdmin'),  'admin@staff.test',  'Admin One',      'admin'),
  (t.id('sAdmin2'), 'admin2@staff.test', 'Admin Two',      'admin'),
  (t.id('sCafe'),   'cafe@staff.test',   'Cafe Operator',  'operator'),
  (t.id('sRes'),    'res@staff.test',    'Research Operator', 'operator'),
  (t.id('sRev'),    'rev@staff.test',    'Research Reviewer', 'reviewer');
-- The migration gave nobody an assignment here (these rows are newer), so each is given exactly what the name says.
delete from public.staff_assignments;
insert into public.staff_assignments (staff_id, role, door) values
  (t.id('sCafe'), 'operator', 1), (t.id('sRes'), 'operator', 2), (t.id('sRev'), 'reviewer', 2);
insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data) values
  (t.id('uAdmin'),  'admin@staff.test',  now(), '{"provider":"google"}'),
  (t.id('uAdmin2'), 'admin2@staff.test', now(), '{"provider":"google"}'),
  (t.id('uCafe'),   'cafe@staff.test',   now(), '{"provider":"google"}'),
  (t.id('uRes'),    'res@staff.test',    now(), '{"provider":"google"}'),
  (t.id('uRev'),    'rev@staff.test',    now(), '{"provider":"google"}'),
  (t.id('uA'),      'a@cust.test',       now(), '{"provider":"google"}');
insert into public.staff_sessions (session_id, staff_id) select s.auth_user_id, s.id from public.staff_users s where s.auth_user_id is not null;
insert into public.server_secrets (name, value) values ('staff_proof_key', 'test-staff-proof-key-0123456789abcdef') on conflict (name) do update set value = excluded.value;
create function pg_temp.cust(n text) returns uuid language sql as $$ select customer_id from public.customer_identities where auth_user_id = t.id(n) $$;
update public.customers set email = 'a@cust.test', email_verified_at = now() where id = pg_temp.cust('uA');

-- A cafe service (door 1) and a research service (door 2).
insert into public.services (id, category_id, slug, service_class, status, door)
  select t.id('svcC'), id, 'door-cafe', 'remote', 'draft', 1 from public.service_categories where slug = 'cvs-and-letters';
insert into public.services (id, category_id, slug, service_class, status, door)
  select t.id('svcR'), id, 'door-research', 'remote', 'draft', 2 from public.service_categories where slug = 'cvs-and-letters';
insert into public.service_versions (id, service_id, version_number, created_by, form_schema, pricing_rules, delivery_mode, grace_days) values
  (t.id('vC'), t.id('svcC'), 1, t.id('sAdmin'), '{"version":1,"sections":[]}'::jsonb, '{"includedRevisions": 2}'::jsonb, 'attachment', 14),
  (t.id('vR'), t.id('svcR'), 1, t.id('sAdmin'), '{"version":1,"sections":[]}'::jsonb, '{"includedRevisions": 2}'::jsonb, 'attachment', 14);

insert into public.tickets (id, ticket_type, customer_id, service_version_id, status, current_stage, assignee_id, is_test) values
  (t.id('tkC'),  'service_request', pg_temp.cust('uA'), t.id('vC'), 'in_progress',      'paid',    t.id('sCafe'), true),
  (t.id('tkR'),  'service_request', pg_temp.cust('uA'), t.id('vR'), 'in_progress',      'paid',    t.id('sRes'),  true),
  (t.id('tkCU'), 'service_request', pg_temp.cust('uA'), t.id('vC'), 'in_progress',      'paid',    null,          true),
  (t.id('tkRU'), 'service_request', pg_temp.cust('uA'), t.id('vR'), 'in_progress',      'paid',    null,          true),
  (t.id('tkCP'), 'service_request', pg_temp.cust('uA'), t.id('vC'), 'awaiting_payment', 'payment', null,          true),
  (t.id('tkRP'), 'service_request', pg_temp.cust('uA'), t.id('vR'), 'awaiting_payment', 'payment', null,          true),
  (t.id('tkEP'), 'enquiry',         pg_temp.cust('uA'), null,       'awaiting_payment', 'payment', null,          true);
insert into public.payments (id, ticket_id, payment_method_id, amount_expected_minor, status, expires_at, claimed_paid_at, amount_claimed_minor)
  select v.pid, v.tid, m.id, 500000, 'awaiting_confirmation', now() + interval '2 days', now() - interval '1 hour', 500000
    from public.payment_methods m,
         (values (t.id('payCP'), t.id('tkCP')), (t.id('payRP'), t.id('tkRP')), (t.id('payEP'), t.id('tkEP'))) v(pid, tid)
   where m.code = 'bank_transfer';
insert into public.bank_credits (id, credited_at, amount_minor, sender_name, bank_reference) values
  (t.id('crC'), now(), 500000, 'Payer C', 'C-1'), (t.id('crR'), now(), 500000, 'Payer R', 'R-1'), (t.id('crE'), now(), 500000, 'Payer E', 'E-1');
insert into public.documents (id, ticket_id, kind, storage_path, original_filename, mime_type, size_bytes, checksum_sha256) values
  (t.id('docCU'), t.id('tkCU'), 'deliverable', 'tickets/' || t.id('tkCU') || '/d1', 'cu.pdf', 'application/pdf', 100, repeat('ab', 32)),
  (t.id('docRU'), t.id('tkRU'), 'deliverable', 'tickets/' || t.id('tkRU') || '/d1', 'ru.pdf', 'application/pdf', 100, repeat('cd', 32)),
  (t.id('docC'),  t.id('tkC'),  'deliverable', 'tickets/' || t.id('tkC')  || '/d1', 'c.pdf',  'application/pdf', 100, repeat('ef', 32));
insert into public.deletion_tasks (ticket_id, assigned_staff_id, due_at, status) values
  (t.id('tkC'), t.id('sCafe'), now() + interval '1 day', 'open'),
  (t.id('tkRU'), null, now() + interval '1 day', 'open');

do $$
declare v text; n int; r record; tk_c text; tk_r text; tk_cu text; tk_ru text; newid uuid;
begin
  select reference into tk_c from public.tickets where id = t.id('tkC');
  select reference into tk_r from public.tickets where id = t.id('tkR');
  select reference into tk_cu from public.tickets where id = t.id('tkCU');
  select reference into tk_ru from public.tickets where id = t.id('tkRU');

  -- ===================================================================================================================
  -- 0. What is open to whom
  -- ===================================================================================================================
  perform t.ok((select relrowsecurity from pg_class where oid = 'public.staff_assignments'::regclass), 'TD-0a row-level security is on for staff assignments');
  perform t.ok(not has_table_privilege('authenticated', 'public.staff_assignments', 'select') and not has_table_privilege('authenticated', 'public.staff_assignments', 'insert')
               and not has_table_privilege('anon', 'public.staff_assignments', 'select'), 'TD-0b browser roles cannot read or write assignments directly');
  for r in select unnest(array['staff_team()', 'staff_register(text, text, boolean, jsonb, text[])', 'staff_update_access(uuid, text, boolean, jsonb, text[])',
                               'staff_set_active(uuid, boolean)', 'staff_note_welcome(uuid, boolean, text)', 'staff_my_access()']) as sig loop
    if has_function_privilege('anon', 'public.' || r.sig, 'execute') then raise exception 'FAIL: anon can run %', r.sig; end if;
    if not has_function_privilege('authenticated', 'public.' || r.sig, 'execute') then raise exception 'FAIL: signed-in staff cannot run %', r.sig; end if;
  end loop;
  for r in select unnest(array['require_team_admin()', 'team_parse_access(jsonb)', 'team_clean_languages(text[])', 'team_release_work(uuid, smallint)',
                               'ticket_door(uuid)', 'staff_serves_door(smallint)']) as sig loop
    if has_function_privilege('anon', 'public.' || r.sig, 'execute') or has_function_privilege('authenticated', 'public.' || r.sig, 'execute') then
      raise exception 'FAIL: internal helper % is callable from a browser role', r.sig;
    end if;
  end loop;
  perform t.ok(true, 'TD-0c the admin functions are open to signed-in staff only, and the helpers to nobody outside the database');

  -- ===================================================================================================================
  -- 1. The role summary follows the assignments
  -- ===================================================================================================================
  perform t.ok((select role from public.staff_users where id = t.id('sCafe')) = 'operator' and (select role from public.staff_users where id = t.id('sRev')) = 'reviewer',
               'TD-1a an operator assignment makes the summary role operator, and a reviewer-only person is a reviewer');
  insert into public.staff_assignments (staff_id, role, door) values (t.id('sRev'), 'operator', 1);
  perform t.ok((select role from public.staff_users where id = t.id('sRev')) = 'operator', 'TD-1b adding an operator assignment makes a reviewer an operator');
  delete from public.staff_assignments where staff_id = t.id('sRev') and role = 'operator';
  perform t.ok((select role from public.staff_users where id = t.id('sRev')) = 'reviewer', 'TD-1c removing the last operator assignment makes them a reviewer again');
  perform t.ok((select role from public.staff_users where id = t.id('sAdmin')) = 'admin', 'TD-1d an admin is never changed by assignments');
  insert into public.staff_assignments (staff_id, role, door) values (t.id('sAdmin2'), 'operator', 1);
  perform t.ok((select role from public.staff_users where id = t.id('sAdmin2')) = 'admin', 'TD-1e even an assignment added to an admin by hand leaves them an admin');
  delete from public.staff_assignments where staff_id = t.id('sAdmin2');
  perform t.ok((select role from public.staff_users where id = t.id('sAdmin2')) = 'admin', 'TD-1f and removing it does too');

  -- ===================================================================================================================
  -- 2. Only an admin, with two-step verification, can manage staff
  -- ===================================================================================================================
  for r in select * from (values
      ('operator', t.id('uCafe')), ('reviewer', t.id('uRev'))) x(label, uid) loop
    v := t.staff(r.uid, '(select count(*) from public.staff_team())');
    perform t.ok(v like '%team: not_allowed', 'TD-2a a ' || r.label || ' cannot list the team (' || v || ')');
    v := t.staff(r.uid, $q$(select out_staff_id from public.staff_register('x@y.test', 'Xx Yy', false, '[{"role":"operator","door":1}]'::jsonb, null))$q$);
    perform t.ok(v like '%team: not_allowed', 'TD-2b a ' || r.label || ' cannot register staff');
    v := t.staff(r.uid, format('(select out_staff_id from public.staff_set_active(%L, false))', t.id('sRes')));
    perform t.ok(v like '%team: not_allowed', 'TD-2c a ' || r.label || ' cannot deactivate staff');
    v := t.staff(r.uid, format('public.staff_note_welcome(%L, true, null)', t.id('sRes')));
    perform t.ok(v like '%team: not_allowed', 'TD-2d a ' || r.label || ' cannot record a welcome email');
  end loop;
  v := t.staff(t.id('uAdmin'), '(select count(*) from public.staff_team())', 'aal1');
  perform t.ok(v like 'ERROR%', 'TD-2e an admin without the second step is refused (' || v || ')');
  v := t.anon('(select count(*) from public.staff_team())');
  perform t.ok(v like 'ERROR: permission denied%', 'TD-2f a visitor cannot call it at all');
  v := t.staff(t.id('uAdmin'), '(select count(*) from public.staff_team())');
  perform t.ok(v = '5', 'TD-2g an admin sees all five people (' || v || ')');
  v := t.staff(t.id('uAdmin'), $q$(select out_is_self::text || out_is_admin::text from public.staff_team() where out_email = 'admin@staff.test')$q$);
  perform t.ok(v = 'truetrue', 'TD-2h the list marks which row is the caller');

  -- ===================================================================================================================
  -- 3. Registering staff
  -- ===================================================================================================================
  v := t.staff(t.id('uAdmin'), $q$(select out_staff_id from public.staff_register('nobody', 'Ada Obi', false, '[{"role":"operator","door":1}]'::jsonb, null))$q$);
  perform t.ok(v like '%staff_register: invalid_email', 'TD-3a an address without an @ is refused');
  v := t.staff(t.id('uAdmin'), $q$(select out_staff_id from public.staff_register('a@b.test', 'A', false, '[{"role":"operator","door":1}]'::jsonb, null))$q$);
  perform t.ok(v like '%staff_register: invalid_name', 'TD-3b a one-letter name is refused');
  v := t.staff(t.id('uAdmin'), $q$(select out_staff_id from public.staff_register('a@b.test', 'Ada Obi', false, '[]'::jsonb, null))$q$);
  perform t.ok(v like '%staff_register: needs_access', 'TD-3c a non-admin with no access is refused');
  v := t.staff(t.id('uAdmin'), $q$(select out_staff_id from public.staff_register('a@b.test', 'Ada Obi', true, '[{"role":"operator","door":1}]'::jsonb, null))$q$);
  perform t.ok(v like '%staff_register: admin_has_all_access', 'TD-3d an admin cannot also be given doors');
  v := t.staff(t.id('uAdmin'), $q$(select out_staff_id from public.staff_register('a@b.test', 'Ada Obi', false, '[{"role":"admin","door":1}]'::jsonb, null))$q$);
  perform t.ok(v like '%team: invalid_access', 'TD-3e a role other than operator or reviewer is refused');
  v := t.staff(t.id('uAdmin'), $q$(select out_staff_id from public.staff_register('a@b.test', 'Ada Obi', false, '[{"role":"operator","door":3}]'::jsonb, null))$q$);
  perform t.ok(v like '%team: invalid_access', 'TD-3f door 3 (reserved) is refused');
  v := t.staff(t.id('uAdmin'), $q$(select out_staff_id from public.staff_register('a@b.test', 'Ada Obi', false, '[{"role":"operator","door":"1"}]'::jsonb, null))$q$);
  perform t.ok(v like '%team: invalid_access', 'TD-3g a door given as text is refused');
  v := t.staff(t.id('uAdmin'), $q$(select out_staff_id from public.staff_register('a@b.test', 'Ada Obi', false, '[{"role":"operator","door":1.5}]'::jsonb, null))$q$);
  perform t.ok(v like '%team: invalid_access', 'TD-3h a fractional door is refused');
  v := t.staff(t.id('uAdmin'), $q$(select out_staff_id from public.staff_register('a@b.test', 'Ada Obi', false, '{"role":"operator","door":1}'::jsonb, null))$q$);
  perform t.ok(v like '%team: invalid_access', 'TD-3i access that is not a list is refused');
  v := t.staff(t.id('uAdmin'), $q$(select out_staff_id from public.staff_register('a@b.test', 'Ada Obi', false, '[{"role":"operator","door":1}]'::jsonb, array['en','fr']))$q$);
  perform t.ok(v like '%team: invalid_languages', 'TD-3j a language the platform does not serve is refused');
  v := t.staff(t.id('uAdmin'), $q$(select out_staff_id from public.staff_register('CAFE@staff.test', 'Ada Obi', false, '[{"role":"operator","door":1}]'::jsonb, null))$q$);
  perform t.ok(v like '%staff_register: already_registered', 'TD-3k an address that is already staff is refused, whatever its case');
  v := t.staff(t.id('uAdmin'), $q$(select out_staff_id from public.staff_register('a@cust.test', 'Ada Obi', false, '[{"role":"operator","door":1}]'::jsonb, null))$q$);
  perform t.ok(v like '%staff_register: email_is_customer', 'TD-3l an address that already has a customer account is refused');
  select count(*) into n from public.staff_users where email in ('nobody', 'a@b.test');
  perform t.ok(n = 0, 'TD-3m none of the refused attempts left a row behind');

  v := t.staff(t.id('uAdmin'), $q$(select out_staff_id from public.staff_register('  New.Person@Example.TEST ', '  Ngozi    Eze ', false,
        '[{"role":"operator","door":2},{"role":"reviewer","door":1},{"role":"operator","door":2}]'::jsonb, array['yo','en','yo']))$q$);
  perform t.ok(v ~ '^[0-9a-f-]{36}$', 'TD-3n a valid registration succeeds (' || v || ')');
  newid := v::uuid;
  select email, full_name, role, languages, invited_by, active, welcome_sent_at, welcome_error into r from public.staff_users where id = newid;
  perform t.ok(r.email = 'new.person@example.test' and r.full_name = 'Ngozi Eze', 'TD-3o the address is lowercased and trimmed, and the name is tidied');
  perform t.ok(r.role = 'operator' and r.languages = array['en', 'yo'] and r.invited_by = t.id('sAdmin') and r.active, 'TD-3p holding an operator role makes the summary role operator, languages are de-duplicated, and the inviter is recorded');
  perform t.ok(r.welcome_sent_at is null and r.welcome_error is null, 'TD-3q no welcome email is recorded yet');
  select count(*) into n from public.staff_assignments where staff_id = newid;
  perform t.ok(n = 2 and exists (select 1 from public.staff_assignments where staff_id = newid and role = 'operator' and door = 2)
               and exists (select 1 from public.staff_assignments where staff_id = newid and role = 'reviewer' and door = 1)
               and (select assigned_by from public.staff_assignments where staff_id = newid limit 1) = t.id('sAdmin'), 'TD-3r the two distinct assignments were stored, with the admin as assigner');
  perform t.ok((select count(*) from public.audit_log where action = 'register staff' and entity_id = newid and actor_id = t.id('sAdmin')) = 1, 'TD-3s the registration is audited');

  -- The person then signs in for the first time: the account links to the staff record and gets no customer profile.
  insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data) values (t.id('uNew'), 'new.person@example.test', now(), '{"provider":"google"}');
  perform t.ok((select auth_user_id from public.staff_users where id = newid) = t.id('uNew')
               and not exists (select 1 from public.customers c where lower(c.email) = 'new.person@example.test'), 'TD-3t on first sign-in the account links to the staff record and no customer profile is made');
  insert into public.staff_sessions (session_id, staff_id) values (t.id('uNew'), newid);

  v := t.staff(t.id('uAdmin'), $q$(select out_is_admin::text || out_access::text from public.staff_register('second.admin@example.test', 'Second Admin', true, '[]'::jsonb, null))$q$);
  perform t.ok(v = 'true[]', 'TD-3u an admin can be registered, with no assignments (' || v || ')');
  perform t.ok((select role from public.staff_users where email = 'second.admin@example.test') = 'admin', 'TD-3v and holds the admin role');

  -- ===================================================================================================================
  -- 4. What each person holds
  -- ===================================================================================================================
  v := t.staff(t.id('uNew'), $q$(select string_agg(out_role || out_door::text, ',') from public.staff_my_access())$q$);
  perform t.ok(v = 'operator2,reviewer1', 'TD-4a a person sees their own assignments (' || v || ')');
  v := t.staff(t.id('uAdmin'), '(select count(*) from public.staff_my_access())');
  perform t.ok(v = '0', 'TD-4b an admin has no rows, because an admin holds everything');
  v := t.anon('(select count(*) from public.staff_my_access())');
  perform t.ok(v like 'ERROR: permission denied%', 'TD-4c a visitor cannot ask');
  v := t.staff(t.id('uA'), '(select count(*) from public.staff_my_access())');
  perform t.ok(v like '%team: not_allowed', 'TD-4d a signed-in customer, who is not staff, cannot ask either (' || v || ')');

  -- The door helper itself. The person registered above holds operator in door 2 and only reviewer in door 1.
  perform t.ok(t.owner(t.id('uNew'), 'public.staff_serves_door(2::smallint)') = 'true', 'TD-4e an operator serves the door they are an operator in');
  perform t.ok(t.owner(t.id('uNew'), 'public.staff_serves_door(1::smallint)') = 'false', 'TD-4f and not a door where they are only a reviewer');
  perform t.ok(t.owner(t.id('uNew'), 'public.staff_serves_door(null::smallint)') = 'true', 'TD-4g a request with no door yet is open to any operator');
  perform t.ok(t.owner(t.id('uCafe'), 'public.staff_serves_door(1::smallint)') = 'true' and t.owner(t.id('uCafe'), 'public.staff_serves_door(2::smallint)') = 'false', 'TD-4h a cafe operator serves the cafe and not research');
  perform t.ok(t.owner(t.id('uRev'), 'public.staff_serves_door(2::smallint)') = 'false' and t.owner(t.id('uRev'), 'public.staff_serves_door(null::smallint)') = 'false', 'TD-4i a reviewer serves no door, not even a request that has none');
  perform t.ok(t.owner(t.id('uAdmin'), 'public.staff_serves_door(1::smallint)') = 'true' and t.owner(t.id('uAdmin'), 'public.staff_serves_door(null::smallint)') = 'true', 'TD-4j an admin serves every door');
  perform t.ok(t.owner(t.id('uA'), 'public.staff_serves_door(1::smallint)') = 'false', 'TD-4k and a customer serves none');

  -- ===================================================================================================================
  -- 5. Welcome email record
  -- ===================================================================================================================
  v := t.staff(t.id('uAdmin'), format('public.staff_note_welcome(%L, false, %L)', newid, repeat('x', 300)));
  perform t.ok(v is null or v = '', 'TD-5a a failed send can be recorded');
  perform t.ok((select length(welcome_error) from public.staff_users where id = newid) = 100 and (select welcome_sent_at from public.staff_users where id = newid) is null, 'TD-5b the error code is cut to 100 characters and no sent time is set');
  perform t.staff(t.id('uAdmin'), format('public.staff_note_welcome(%L, true, null)', newid));
  perform t.ok((select welcome_sent_at from public.staff_users where id = newid) is not null and (select welcome_error from public.staff_users where id = newid) is null, 'TD-5c a successful send sets the time and clears the error');
  perform t.staff(t.id('uAdmin'), format('public.staff_note_welcome(%L, false, ''resend:rate_limited'')', newid));
  perform t.ok((select welcome_sent_at from public.staff_users where id = newid) is not null and (select welcome_error from public.staff_users where id = newid) = 'resend:rate_limited', 'TD-5d a later failed resend keeps the time of the earlier success');
  v := t.staff(t.id('uAdmin'), format('public.staff_note_welcome(%L, true, null)', gen_random_uuid()));
  perform t.ok(v like '%staff_note_welcome: not_found', 'TD-5e an unknown person is reported');

  -- ===================================================================================================================
  -- 6. The door lock
  -- ===================================================================================================================
  -- Queues
  v := t.staff(t.id('uCafe'), $q$(select string_agg(ticket_reference, ',' order by ticket_reference) from public.staff_work_queue())$q$);
  perform t.ok(v = (select string_agg(x, ',' order by x) from unnest(array[tk_c, tk_cu]) x), 'TD-6a the cafe operator sees only cafe work (' || coalesce(v, 'none') || ')');
  v := t.staff(t.id('uRes'), $q$(select string_agg(ticket_reference, ',' order by ticket_reference) from public.staff_work_queue())$q$);
  perform t.ok(v = (select string_agg(x, ',' order by x) from unnest(array[tk_r, tk_ru]) x), 'TD-6b the research operator sees only research work');
  v := t.staff(t.id('uAdmin'), '(select count(*) from public.staff_work_queue())');
  perform t.ok(v = '4', 'TD-6c an admin sees the work of both doors (' || v || ')');
  v := t.staff(t.id('uRev'), '(select count(*) from public.staff_work_queue())');
  perform t.ok(v like '%workflow: not_allowed', 'TD-6d a reviewer has no work queue');
  v := t.staff(t.id('uCafe'), $q$(select string_agg(ticket_reference, ',' order by ticket_reference) from public.staff_payment_queue())$q$);
  perform t.ok(v = (select string_agg(x, ',' order by x) from (select reference x from public.tickets where id in (t.id('tkCP'), t.id('tkEP'))) y), 'TD-6e the cafe operator sees cafe payments and the enquiry that has no door yet (' || coalesce(v, 'none') || ')');
  v := t.staff(t.id('uRes'), $q$(select string_agg(ticket_reference, ',' order by ticket_reference) from public.staff_payment_queue())$q$);
  perform t.ok(v = (select string_agg(x, ',' order by x) from (select reference x from public.tickets where id in (t.id('tkRP'), t.id('tkEP'))) y), 'TD-6f the research operator sees research payments and that same enquiry');
  v := t.staff(t.id('uAdmin'), '(select count(*) from public.staff_payment_queue())');
  perform t.ok(v = '3', 'TD-6g an admin sees every payment (' || v || ')');

  -- Reading a ticket
  v := t.staff(t.id('uRes'), format('public.staff_ticket_detail(%L)', tk_cu));
  perform t.ok(v like '%workflow: wrong_door', 'TD-6h a research operator cannot open an unassigned cafe request (' || left(v, 60) || ')');
  v := t.staff(t.id('uCafe'), format('(public.staff_ticket_detail(%L) -> ''ticket'' ->> ''reference'')', tk_cu));
  perform t.ok(v = tk_cu, 'TD-6i a cafe operator can');
  v := t.staff(t.id('uAdmin'), format('(public.staff_ticket_detail(%L) -> ''ticket'' ->> ''reference'')', tk_ru));
  perform t.ok(v = tk_ru, 'TD-6j and an admin can open either');
  v := t.staff(t.id('uRes'), format('public.staff_ticket_detail(%L)', tk_c));
  perform t.ok(v like '%workflow: not_your_ticket', 'TD-6k a request assigned to someone else still reports ownership first (' || left(v, 60) || ')');

  -- Direct table reads follow the same lock
  v := t.staff(t.id('uCafe'), format('public.staff_ticket_access(%L)', t.id('tkC')));
  perform t.ok(v = 'true', 'TD-6m a cafe operator may read rows of their own cafe ticket');
  v := t.staff(t.id('uRes'), format('public.staff_ticket_access(%L)', t.id('tkR')));
  perform t.ok(v = 'true', 'TD-6n and a research operator those of their research ticket');
  update public.tickets set assignee_id = t.id('sCafe') where id = t.id('tkR');
  v := t.staff(t.id('uCafe'), format('public.staff_ticket_access(%L)', t.id('tkR')));
  perform t.ok(v = 'false', 'TD-6o even if a research ticket were assigned to a cafe operator, the door keeps the rows closed to them');
  update public.tickets set assignee_id = t.id('sRes') where id = t.id('tkR');

  -- Payments
  v := t.staff(t.id('uRes'), format('(select out_status from public.confirm_payment(%L, %L))', t.id('payCP'), t.id('crC')));
  perform t.ok(v like '%confirm_payment: wrong_door', 'TD-6p a research operator cannot confirm a cafe payment (' || v || ')');
  v := t.staff(t.id('uCafe'), format('(select out_status from public.confirm_payment(%L, %L))', t.id('payRP'), t.id('crR')));
  perform t.ok(v like '%confirm_payment: wrong_door', 'TD-6q a cafe operator cannot confirm a research payment');
  perform t.ok((select status from public.payments where id in (t.id('payCP')) ) = 'awaiting_confirmation' and (select status from public.tickets where id = t.id('tkCP')) = 'awaiting_payment', 'TD-6r the refused confirmations changed nothing');
  v := t.staff(t.id('uCafe'), format('(select out_status from public.confirm_payment(%L, %L))', t.id('payCP'), t.id('crC')));
  perform t.ok(v = 'paid' and (select assignee_id from public.tickets where id = t.id('tkCP')) = t.id('sCafe'), 'TD-6s the cafe operator can confirm it, and the request is theirs (' || v || ')');
  v := t.staff(t.id('uRes'), format('(select out_status from public.confirm_payment(%L, %L))', t.id('payEP'), t.id('crE')));
  perform t.ok(v = 'paid', 'TD-6t any operator can confirm a payment on an enquiry that has no door yet (' || v || ')');
  v := t.staff(t.id('uAdmin'), format('(select out_status from public.confirm_payment(%L, %L))', t.id('payRP'), t.id('crR')));
  perform t.ok(v = 'paid', 'TD-6u an admin can confirm a payment of either door');

  update public.payments set status = 'expired' where id = t.id('payCP');
  update public.tickets set status = 'expired', purge_due_at = now() + interval '1 day', assignee_id = null where id = t.id('tkCP');
  v := t.staff(t.id('uRes'), format('public.reopen_payment(%L, ''Customer rang us'')', t.id('payCP')));
  perform t.ok(v like '%reopen_payment: wrong_door', 'TD-6v a research operator cannot reopen a cafe payment');
  v := t.staff(t.id('uCafe'), format('public.reopen_payment(%L, ''Customer rang us'')', t.id('payCP')));
  perform t.ok(v not like 'ERROR%', 'TD-6w a cafe operator can');

  -- Money in: confirm_topup
  update public.payments set status = 'underpaid', amount_received_minor = 100000, confirmed_at = now(), settle_by = now() + interval '2 days' where id = t.id('payRP');
  update public.tickets set assignee_id = null where id = t.id('tkRP');
  insert into public.bank_credits (id, credited_at, amount_minor, sender_name, bank_reference) values (t.id('crTop'), now(), 400000, 'Payer R', 'R-2');
  v := t.staff(t.id('uCafe'), format('(select out_status from public.confirm_topup(%L, %L))', t.id('payRP'), t.id('crTop')));
  perform t.ok(v like '%confirm_topup: wrong_door', 'TD-6x a cafe operator cannot confirm a top-up on a research request');

  -- Files, delivery and deletion on unassigned requests of the other door
  v := t.staff(t.id('uRes'), format('(select out_storage_path from public.authorize_file_download(%L))', t.id('docCU')));
  perform t.ok(v like '%workflow: wrong_door', 'TD-6y a research operator cannot download a cafe request''s file');
  v := t.staff(t.id('uCafe'), format('(select count(*) from public.authorize_file_download(%L))', t.id('docCU')));
  perform t.ok(v = '1', 'TD-6z a cafe operator can');
  v := t.staff(t.id('uRes'), format('public.remove_deliverable(%L)', t.id('docCU')));
  perform t.ok(v like '%workflow: wrong_door', 'TD-6aa a research operator cannot remove a cafe deliverable');
  v := t.staff(t.id('uRes'), format('public.register_deliverable(%L, %L, ''x.pdf'', ''application/pdf'', 100, %L)', t.id('tkCU'), 'tickets/' || t.id('tkCU') || '/new1', repeat('ab', 32)));
  perform t.ok(v like '%workflow: wrong_door', 'TD-6ab a research operator cannot add a deliverable to a cafe request');
  v := t.staff(t.id('uRes'), format('(select out_delivery_id from public.begin_delivery(%L))', t.id('tkCU')));
  perform t.ok(v like '%workflow: wrong_door', 'TD-6ac a research operator cannot begin a cafe delivery');
  v := t.staff(t.id('uCafe'), format('public.attest_deletion(%L, ''done'')', (select id from public.deletion_tasks where ticket_id = t.id('tkRU'))));
  perform t.ok(v like '%workflow: wrong_door', 'TD-6ad a cafe operator cannot attest a research request''s deletion task (' || coalesce(v, 'null') || ')');
  perform t.ok((select count(*) from public.documents where ticket_id = t.id('tkCU') and storage_path is not null) = 1, 'TD-6ae the refused calls changed nothing');

  -- ===================================================================================================================
  -- 7. Changing access
  -- ===================================================================================================================
  v := t.staff(t.id('uAdmin'), format('(select out_staff_id from public.staff_update_access(%L, ''Self'', true, ''[]''::jsonb, null))', t.id('sAdmin')));
  perform t.ok(v like '%staff_update: cannot_change_self', 'TD-7a an admin cannot change their own record');
  v := t.staff(t.id('uAdmin'), format('(select out_staff_id from public.staff_update_access(%L, ''Nobody Here'', false, ''[{"role":"operator","door":1}]''::jsonb, null))', gen_random_uuid()));
  perform t.ok(v like '%staff_update: not_found', 'TD-7b an unknown person is reported');
  v := t.staff(t.id('uAdmin'), format('(select out_staff_id from public.staff_update_access(%L, ''Cafe Operator'', false, ''[]''::jsonb, null))', t.id('sCafe')));
  perform t.ok(v like '%staff_update: needs_access', 'TD-7c taking away all access is refused: deactivate instead');
  v := t.staff(t.id('uAdmin'), format('(select out_staff_id from public.staff_update_access(%L, ''X'', false, ''[{"role":"operator","door":1}]''::jsonb, null))', t.id('sCafe')));
  perform t.ok(v like '%staff_update: invalid_name', 'TD-7d a bad name is refused');

  -- Give the cafe operator some open work, then take the cafe door away from them.
  update public.tickets set assignee_id = t.id('sCafe') where id = t.id('tkCU');
  v := t.staff(t.id('uAdmin'), format('(select out_released::text || out_access_changed::text from public.staff_update_access(%L, ''Cafe Operator'', false, ''[{"role":"operator","door":2}]''::jsonb, null))', t.id('sCafe')));
  perform t.ok(v = '2true', 'TD-7e removing the cafe door hands back their two open cafe requests (' || v || ')');
  perform t.ok((select count(*) from public.tickets where assignee_id = t.id('sCafe') and status in ('in_progress', 'delivered')) = 0, 'TD-7f none of their open work is left with them');
  perform t.ok((select assigned_staff_id from public.deletion_tasks where ticket_id = t.id('tkC')) is null, 'TD-7g and the deletion task of a released request is released too');
  perform t.ok((select assignee_id from public.tickets where id = t.id('tkR')) = t.id('sRes'), 'TD-7h other people''s requests are untouched');
  v := t.staff(t.id('uCafe'), '(select count(*) from public.staff_work_queue())');
  perform t.ok(v = '2', 'TD-7i they now see the research door instead: its two unassigned open requests, and none of door 1 (' || v || ')');
  v := t.staff(t.id('uCafe'), format('public.staff_ticket_detail(%L)', tk_c));
  perform t.ok(v like '%workflow: wrong_door', 'TD-7j and can no longer open a cafe request');
  perform t.ok((select role from public.staff_users where id = t.id('sCafe')) = 'operator', 'TD-7k they are still an operator, now of door 2');
  perform t.ok((select count(*) from public.audit_log where action = 'update staff access' and entity_id = t.id('sCafe')
                  and (detail ->> 'released_requests')::int = 2 and detail -> 'before' = '[{"role": "operator", "door": 1}]'::jsonb) = 1, 'TD-7l the change is audited with before, after and the count released');
  v := t.staff(t.id('uAdmin'), format('(select out_access_changed::text from public.staff_update_access(%L, ''Cafe Operator Renamed'', false, ''[{"role":"operator","door":2}]''::jsonb, array[''en'', ''ha'']))', t.id('sCafe')));
  perform t.ok(v = 'false' and (select full_name from public.staff_users where id = t.id('sCafe')) = 'Cafe Operator Renamed' and (select languages from public.staff_users where id = t.id('sCafe')) = array['en', 'ha'],
               'TD-7m changing only a name or language is not reported as an access change');

  -- Reviewer to operator, operator to admin, admin to staff
  v := t.staff(t.id('uAdmin'), format('(select out_access::text from public.staff_update_access(%L, ''Research Reviewer'', false, ''[{"role":"reviewer","door":2},{"role":"operator","door":1}]''::jsonb, null))', t.id('sRev')));
  perform t.ok((select role from public.staff_users where id = t.id('sRev')) = 'operator', 'TD-7n giving a reviewer an operator door makes them an operator');
  v := t.staff(t.id('uAdmin'), format('(select out_is_admin::text from public.staff_update_access(%L, ''Research Reviewer'', true, ''[]''::jsonb, null))', t.id('sRev')));
  perform t.ok(v = 'true' and (select role from public.staff_users where id = t.id('sRev')) = 'admin' and (select count(*) from public.staff_assignments where staff_id = t.id('sRev')) = 0, 'TD-7o promoting to admin clears their assignments');
  v := t.staff(t.id('uAdmin'), format('(select out_is_admin::text from public.staff_update_access(%L, ''Research Reviewer'', false, ''[{"role":"reviewer","door":2}]''::jsonb, null))', t.id('sRev')));
  perform t.ok(v = 'false' and (select role from public.staff_users where id = t.id('sRev')) = 'reviewer', 'TD-7p demoting an admin needs access, and gives it');

  -- An admin can demote another admin (the caller is always an admin who remains), and the person demoted needs access.
  v := t.staff(t.id('uAdmin'), format('(select out_staff_id from public.staff_update_access(%L, ''Admin Two'', false, ''[]''::jsonb, null))', t.id('sAdmin2')));
  perform t.ok(v like '%staff_update: needs_access', 'TD-7q demoting an admin without giving them access is refused');
  v := t.staff(t.id('uAdmin'), format('(select out_staff_id from public.staff_update_access(%L, ''Admin Two'', false, ''[{"role":"reviewer","door":1}]''::jsonb, null))', t.id('sAdmin2')));
  perform t.ok(v ~ '^[0-9a-f-]{36}$' and (select role from public.staff_users where id = t.id('sAdmin2')) = 'reviewer', 'TD-7r an admin can be demoted by another admin (' || v || ')');
  v := t.staff(t.id('uAdmin2'), '(select count(*) from public.staff_team())');
  perform t.ok(v like '%team: not_allowed', 'TD-7s and then has no admin powers');

  -- Taking away one of two doors hands back that door's work only.
  perform t.staff(t.id('uAdmin'), format('(select out_staff_id from public.staff_update_access(%L, ''Research Operator'', false, ''[{"role":"operator","door":1},{"role":"operator","door":2}]''::jsonb, null))', t.id('sRes')));
  update public.tickets set assignee_id = t.id('sRes') where id = t.id('tkCU');
  v := t.staff(t.id('uAdmin'), format('(select out_released::text from public.staff_update_access(%L, ''Research Operator'', false, ''[{"role":"operator","door":2}]''::jsonb, null))', t.id('sRes')));
  perform t.ok(v = '1', 'TD-7t removing the cafe door from someone who keeps research hands back only the cafe request (' || v || ')');
  perform t.ok((select assignee_id from public.tickets where id = t.id('tkCU')) is null and (select assignee_id from public.tickets where id = t.id('tkR')) = t.id('sRes'), 'TD-7u their research request stays with them');
  -- An awaiting-payment request is not open work and is not handed back.
  update public.tickets set assignee_id = t.id('sRes'), status = 'awaiting_payment' where id = t.id('tkRU');
  v := t.staff(t.id('uAdmin'), format('(select out_released::text from public.staff_update_access(%L, ''Research Operator'', false, ''[{"role":"reviewer","door":2}]''::jsonb, null))', t.id('sRes')));
  perform t.ok(v = '2', 'TD-7v taking all operator work away hands back their two open requests but not one still awaiting payment (' || v || ')');
  perform t.ok((select assignee_id from public.tickets where id = t.id('tkRU')) = t.id('sRes'), 'TD-7w which stays assigned');
  perform t.staff(t.id('uAdmin'), format('(select out_staff_id from public.staff_update_access(%L, ''Research Operator'', false, ''[{"role":"operator","door":2}]''::jsonb, null))', t.id('sRes')));
  update public.tickets set assignee_id = t.id('sRes'), status = 'in_progress' where id in (t.id('tkRU'), t.id('tkR'), t.id('tkEP'));

  -- ===================================================================================================================
  -- 8. Deactivating
  -- ===================================================================================================================
  update public.tickets set assignee_id = t.id('sRes') where id in (t.id('tkRU'));
  v := t.staff(t.id('uAdmin'), format('(select out_released::text from public.staff_set_active(%L, false))', t.id('sRes')));
  perform t.ok(v = '3', 'TD-8a deactivating a person hands back all their open requests (' || v || ')');
  perform t.ok(not (select active from public.staff_users where id = t.id('sRes')) and (select count(*) from public.staff_sessions where staff_id = t.id('sRes')) = 0, 'TD-8b they are inactive and their live session is gone, so they are signed out at once');
  v := t.staff(t.id('uRes'), '(select count(*) from public.staff_work_queue())');
  perform t.ok(v like 'ERROR%', 'TD-8c a deactivated person can call nothing (' || v || ')');
  v := t.staff(t.id('uAdmin'), format('(select out_active::text from public.staff_set_active(%L, true))', t.id('sRes')));
  perform t.ok(v = 'true' and (select active from public.staff_users where id = t.id('sRes')), 'TD-8d and can be reactivated');
  v := t.staff(t.id('uRes'), '(select count(*) from public.staff_work_queue())');
  perform t.ok(v like 'ERROR%', 'TD-8e but has no live session until they sign in again, so the screens refuse them still (' || v || ')');
  v := t.staff(t.id('uAdmin'), format('(select out_active::text from public.staff_set_active(%L, false))', t.id('sAdmin')));
  perform t.ok(v like '%staff_set_active: cannot_change_self', 'TD-8f an admin cannot deactivate themselves');
  v := t.staff(t.id('uAdmin'), format('(select out_active::text from public.staff_set_active(%L, null))', t.id('sRes')));
  perform t.ok(v like '%staff_set_active: invalid_request', 'TD-8g a missing choice is refused');
  v := t.staff(t.id('uAdmin'), format('(select out_active::text from public.staff_set_active(%L, false))', gen_random_uuid()));
  perform t.ok(v like '%staff_set_active: not_found', 'TD-8h an unknown person is reported');
  v := t.staff(t.id('uAdmin'), $q$(select out_active::text from public.staff_set_active((select id from public.staff_users where email = 'second.admin@example.test'), false))$q$);
  perform t.ok(v = 'false', 'TD-8i an admin can deactivate another admin');

  -- ===================================================================================================================
  -- 9. The log
  -- ===================================================================================================================
  perform t.ok((select count(*) from public.applied_migrations where filename = '20261211000100_staff_team_and_doors.sql') = 1, 'TD-9a the migration logs itself');
  perform t.ok((select count(*) from public.audit_log where action in ('deactivate staff', 'reactivate staff') and entity_id = t.id('sRes')) = 2, 'TD-9b deactivation and reactivation are both audited');

  raise notice 'ALL STAFF TEAM AND DOOR TESTS PASSED';
end $$;

rollback;
