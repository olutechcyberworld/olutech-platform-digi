-- Intake links (patch 0036). One transaction, rolled back at the end.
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
  select t.id('svc'), id, 'link-test', 'remote', 'draft' from public.service_categories where slug = 'cvs-and-letters';
insert into public.service_versions (id, service_id, version_number, created_by, form_schema, pricing_rules, delivery_mode, grace_days) values
  (t.id('v1'), t.id('svc'), 1, t.id('sAdmin'), '{"version":1,"sections":[]}'::jsonb, '{"includedRevisions": 2}'::jsonb, 'attachment', 14);
create function t.issue(uid uuid, phone text, hash text) returns text language sql as $$
  select t.staff(uid, format('select out_reference from public.issue_intake_link(%L, %L, %L)', t.id('svc'), phone, hash)) $$;

select t.ok(t.issue(t.id('uOp1'), '08031234567', repeat('a', 64)) like 'ERROR: %service_not_available', 'no link for a service that is not live');
update public.services set status = 'active', current_version_id = t.id('v1') where id = t.id('svc');
select t.ok(t.issue(t.id('uRev'), '08031234567', repeat('a', 64)) like 'ERROR: %not_allowed', 'a reviewer cannot send links');
select t.ok(t.issue(t.id('uOp1'), '12345', repeat('a', 64)) like 'ERROR: %invalid_phone', 'a bad number is refused');
create temp table ref1 as select t.issue(t.id('uOp1'), '0803 123 4567', repeat('a', 64)) as r;
select t.ok(r not like 'ERROR%', 'an operator issues a link') from ref1;
select t.ok((select count(*) from public.open_intake_link(repeat('a', 64))) = 1, 'the link opens');
select t.ok((select count(*) from public.open_intake_link(repeat('a', 64))) = 1, 'opening does not use it up');
select t.ok(t.issue(t.id('uOp1'), '+2348031234567', repeat('b', 64)) = (select r from ref1), 'sending again keeps one request');
select t.ok((select count(*) from public.open_intake_link(repeat('a', 64))) = 0, 'the old link stops working');
update public.secure_links set expires_at = now() - interval '1 minute' where token_hash = repeat('b', 64);
select t.ok((select count(*) from public.open_intake_link(repeat('b', 64))) = 0, 'an expired link does not open');
select t.ok(t.anon('select count(*) from public.open_intake_link(repeat(''b'', 64))') like 'ERROR: permission denied%', 'the public cannot call it');
update public.tickets set hold_until = now() - interval '1 day' where channel = 'whatsapp';
select public.job_expire_waiting();
select public.purge_ticket(id) from public.tickets where channel = 'whatsapp';
select t.ok((select count(*) from public.secure_links where phone is not null) = 0, 'a link never used is closed and its number deleted');
rollback;
