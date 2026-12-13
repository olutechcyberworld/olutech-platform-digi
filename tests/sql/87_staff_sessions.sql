-- Staff session limit tests (patch 0011a). One transaction, rolled back at the end.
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
-- Calls as a given sign-in (uid) using a given session id. p_back chooses the proof bucket (0 now, 1 previous, -1 future);
-- p_proof false sends no proof header at all.
create function t.sval(r text, sid uuid, uid uuid, aal text, q text, p_back int default 0, p_proof boolean default true) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal, 'session_id', sid)::text, true);
  perform set_config('request.headers', case when p_proof then json_build_object('x-staff-proof', t.proof(sid, p_back))::text else '' end, true);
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



do $$
declare
  v text; n int; d timestamptz; sid_admin uuid := t.id('uAdmin'); sid_op uuid := t.id('uOp1');
  sess_new uuid := gen_random_uuid(); sess_old uuid := gen_random_uuid();
begin
  -- Fixtures: the shared header gave every staff member a live session (the session id is the sign-in id).
  select count(*) into n from public.staff_sessions;
  if n <> 4 then raise exception 'FAIL: expected four fixture sessions, found %', n; end if;

  -- 1. A live session: the staff functions work, and each way a token can be wrong gives nothing.
  v := t.val('authenticated', sid_admin, 'aal2', 'public.staff_id()');
  if v is distinct from t.id('sAdmin')::text then raise exception 'FAIL: a live aal2 session should identify the staff member, got %', v; end if;
  if t.val('authenticated', sid_admin, 'aal1', 'public.staff_id()') is not null then raise exception 'FAIL: aal1 must give no staff identity'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', sid_admin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  set local role authenticated; v := public.staff_id()::text; reset role; perform set_config('request.jwt.claims', '', true);
  if v is not null then raise exception 'FAIL: a token with no session id must give no staff identity, got %', v; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', sid_admin, 'role', 'authenticated', 'aal', 'aal2', 'session_id', 'not-a-uuid')::text, true);
  set local role authenticated; v := public.staff_id()::text; reset role; perform set_config('request.jwt.claims', '', true);
  if v is not null then raise exception 'FAIL: a malformed session id must give no staff identity, got %', v; end if;
  v := t.sval('authenticated', sid_op, sid_admin, 'aal2', 'public.staff_id()');
  if v is not null then raise exception 'FAIL: another person''s session id must not work, got %', v; end if;
  v := t.sval('authenticated', gen_random_uuid(), sid_admin, 'aal2', 'public.staff_id()');
  if v is not null then raise exception 'FAIL: a session with no row must give no staff identity, got %', v; end if;
  raise notice 'PASS SES-a a live session identifies staff; aal1, no session id, a malformed id, someone else''s session and an unknown session give nothing';

  -- 2. Idle limit (default 10 minutes), at the edges.
  update public.staff_sessions set last_seen_at = now() - interval '9 minutes 30 seconds' where session_id = sid_admin;
  if t.val('authenticated', sid_admin, 'aal2', 'public.staff_id()') is null then raise exception 'FAIL: 9.5 minutes idle should still be live'; end if;
  update public.staff_sessions set last_seen_at = now() - interval '10 minutes 5 seconds' where session_id = sid_admin;
  if t.val('authenticated', sid_admin, 'aal2', 'public.staff_id()') is not null then raise exception 'FAIL: 10 minutes idle must end the session'; end if;
  if t.val('authenticated', sid_admin, 'aal2', 'public.staff_role()') is not null then raise exception 'FAIL: an idle session must give no staff role'; end if;
  v := t.call('authenticated', sid_admin, 'aal2', 'select * from public.staff_payment_queue()');
  if v <> 'payments: not_allowed' then raise exception 'FAIL: a staff function must refuse an idle session: %', v; end if;
  v := t.call('authenticated', sid_admin, 'aal2', 'select * from public.staff_refund_queue()');
  if v <> 'refunds: not_allowed' then raise exception 'FAIL: the refund queue must refuse an idle session: %', v; end if;
  v := t.val('authenticated', sid_admin, 'aal2', '(select count(*) from public.staff_users)');
  if v <> '1' then raise exception 'FAIL: an idle session should see only its own staff record, saw %', v; end if;
  update public.staff_sessions set last_seen_at = now() where session_id = sid_admin;
  v := t.val('authenticated', sid_admin, 'aal2', '(select count(*) from public.staff_users)');
  if v <> '4' then raise exception 'FAIL: a live admin session should see all staff records, saw %', v; end if;
  raise notice 'PASS SES-b ten minutes idle ends a session for every staff function and every staff row rule, and nine and a half minutes does not';

  -- 3. Total time limit (default 4 hours), even for a session that is never idle.
  update public.staff_sessions set started_at = now() - interval '3 hours 59 minutes', last_seen_at = now() where session_id = sid_admin;
  if t.val('authenticated', sid_admin, 'aal2', 'public.staff_id()') is null then raise exception 'FAIL: 3h59m should still be live'; end if;
  update public.staff_sessions set started_at = now() - interval '4 hours 1 minute', last_seen_at = now() where session_id = sid_admin;
  if t.val('authenticated', sid_admin, 'aal2', 'public.staff_id()') is not null then raise exception 'FAIL: an active session past four hours must end'; end if;
  update public.staff_sessions set started_at = now() where session_id = sid_admin;
  raise notice 'PASS SES-c a session that is never idle still ends after four hours';

  -- 4. The limits come from settings and are kept inside safe bounds.
  update public.app_settings set value = '3'::jsonb where key = 'staff_idle_minutes';
  update public.staff_sessions set last_seen_at = now() - interval '4 minutes' where session_id = sid_admin;
  if t.val('authenticated', sid_admin, 'aal2', 'public.staff_id()') is not null then raise exception 'FAIL: the idle setting of 3 minutes was not used'; end if;
  update public.app_settings set value = '0'::jsonb where key = 'staff_idle_minutes';
  update public.staff_sessions set last_seen_at = now() - interval '2 minutes 30 seconds' where session_id = sid_admin;
  if t.val('authenticated', sid_admin, 'aal2', 'public.staff_id()') is not null then raise exception 'FAIL: an idle setting of 0 must fall back to the 2 minute floor, not switch the limit off'; end if;
  update public.staff_sessions set last_seen_at = now() - interval '1 minute' where session_id = sid_admin;
  if t.val('authenticated', sid_admin, 'aal2', 'public.staff_id()') is null then raise exception 'FAIL: with a setting of 0 the floor is 2 minutes, so a session 1 minute idle must still be live'; end if;
  update public.app_settings set value = '-5'::jsonb where key = 'staff_idle_minutes';
  if t.val('authenticated', sid_admin, 'aal2', 'public.staff_id()') is null then raise exception 'FAIL: a negative setting must also fall back to the 2 minute floor'; end if;
  update public.app_settings set value = '999'::jsonb where key = 'staff_idle_minutes';
  update public.staff_sessions set last_seen_at = now() - interval '61 minutes' where session_id = sid_admin;
  if t.val('authenticated', sid_admin, 'aal2', 'public.staff_id()') is not null then raise exception 'FAIL: the idle limit must be capped at 60 minutes'; end if;
  update public.app_settings set value = '10'::jsonb where key = 'staff_idle_minutes';
  update public.app_settings set value = '1'::jsonb where key = 'staff_session_hours';
  update public.staff_sessions set started_at = now() - interval '61 minutes', last_seen_at = now() where session_id = sid_admin;
  if t.val('authenticated', sid_admin, 'aal2', 'public.staff_id()') is not null then raise exception 'FAIL: the hours setting of 1 was not used'; end if;
  update public.app_settings set value = '0'::jsonb where key = 'staff_session_hours';
  update public.staff_sessions set started_at = now() - interval '30 minutes', last_seen_at = now() where session_id = sid_admin;
  if t.val('authenticated', sid_admin, 'aal2', 'public.staff_id()') is null then raise exception 'FAIL: with an hours setting of 0 the floor is one hour, so a session 30 minutes old must still be live'; end if;
  update public.staff_sessions set started_at = now() - interval '61 minutes', last_seen_at = now() where session_id = sid_admin;
  if t.val('authenticated', sid_admin, 'aal2', 'public.staff_id()') is not null then raise exception 'FAIL: with an hours setting of 0 the one hour floor must still end a 61 minute session'; end if;
  update public.app_settings set value = '500'::jsonb where key = 'staff_session_hours';
  update public.staff_sessions set started_at = now() - interval '25 hours', last_seen_at = now() where session_id = sid_admin;
  if t.val('authenticated', sid_admin, 'aal2', 'public.staff_id()') is not null then raise exception 'FAIL: the total limit must be capped at 24 hours'; end if;
  update public.app_settings set value = '4'::jsonb where key = 'staff_session_hours';
  update public.staff_sessions set started_at = now(), last_seen_at = now() where session_id = sid_admin;
  raise notice 'PASS SES-d both limits follow their settings and cannot be switched off or set beyond the caps';

  -- 5. Touching a session extends a live one and never revives an expired one.
  update public.staff_sessions set last_seen_at = now() - interval '5 minutes' where session_id = sid_admin;
  v := t.val('authenticated', sid_admin, 'aal2', '(select out_live::text || '':'' || out_idle_seconds || '':'' || out_reason from public.touch_staff_session())');
  if v <> 'true:600:live' then raise exception 'FAIL: touching a live session should say live with the idle limit, got %', v; end if;
  select last_seen_at into d from public.staff_sessions where session_id = sid_admin;
  if d < now() - interval '5 seconds' then raise exception 'FAIL: touching did not extend the session'; end if;
  v := t.val('authenticated', sid_admin, 'aal2', '(select out_limit_seconds_left from public.touch_staff_session())');
  if v::int not between 14390 and 14400 then raise exception 'FAIL: time left of the 4 hour limit should be about 14400 seconds, got %', v; end if;

  update public.staff_sessions set last_seen_at = now() - interval '11 minutes' where session_id = sid_admin;
  v := t.val('authenticated', sid_admin, 'aal2', '(select out_live::text || '':'' || out_reason from public.touch_staff_session())');
  if v <> 'false:idle' then raise exception 'FAIL: an idle session should answer not live, reason idle, got %', v; end if;
  select last_seen_at into d from public.staff_sessions where session_id = sid_admin;
  if d > now() - interval '10 minutes' then raise exception 'FAIL: touching must not revive an idle session'; end if;
  update public.staff_sessions set started_at = now() - interval '5 hours', last_seen_at = now() where session_id = sid_admin;
  v := t.val('authenticated', sid_admin, 'aal2', '(select out_live::text || '':'' || out_reason from public.touch_staff_session())');
  if v <> 'false:limit' then raise exception 'FAIL: a session past the total limit should answer reason limit, got %', v; end if;
  update public.staff_sessions set started_at = now(), last_seen_at = now() where session_id = sid_admin;
  v := t.val('authenticated', sid_admin, 'aal1', '(select out_live::text || '':'' || out_reason from public.touch_staff_session())');
  if v <> 'false:none' then raise exception 'FAIL: aal1 should answer not live, reason none, got %', v; end if;
  v := t.val('authenticated', pg_temp.cust('uA'), 'aal2', '(select out_live::text || '':'' || out_reason from public.touch_staff_session())');
  if v <> 'false:none' then raise exception 'FAIL: a customer should answer not live, reason none, got %', v; end if;
  v := t.sval('authenticated', gen_random_uuid(), sid_admin, 'aal2', '(select out_live::text || '':'' || out_reason from public.touch_staff_session())');
  if v <> 'false:none' then raise exception 'FAIL: a session with no row should answer not live, reason none, got %', v; end if;
  v := t.call('anon', null, null, 'select * from public.touch_staff_session()');
  if v not like '%permission denied%' then raise exception 'FAIL: a visitor must not touch a session: %', v; end if;
  raise notice 'PASS SES-e touching extends a live session, tells an expired one why, and never revives it';

  -- 6. Starting a session: server layer only, and only for real active staff.
  select count(*) into n from public.staff_sessions where session_id = sess_new;
  if n <> 0 then raise exception 'FAIL: fixture clash'; end if;
  for v in select unnest(array[
    t.call('authenticated', sid_admin, 'aal2', format('select public.start_staff_session(%L, %L)', sid_admin, sess_new)),
    t.call('anon', null, null, format('select public.start_staff_session(%L, %L)', sid_admin, sess_new))]) loop
    if v not like '%permission denied%' then raise exception 'FAIL: a signed-in or anonymous caller must not start a staff session: %', v; end if;
  end loop;
  v := public.start_staff_session(sid_admin, sess_new)::text;
  if v <> t.id('sAdmin')::text then raise exception 'FAIL: starting should return the staff id, got %', v; end if;
  select count(*) into n from public.staff_sessions where session_id = sess_new and staff_id = t.id('sAdmin');
  if n <> 1 then raise exception 'FAIL: the started session was not stored'; end if;
  select count(*) into n from public.audit_log where action = 'staff session started' and entity_id = sess_new and actor_id = t.id('sAdmin')
     and (detail ->> 'other_sessions_ended')::int = 1;
  if n <> 1 then raise exception 'FAIL: a started session must be audited, with the number of other sessions it ended'; end if;
  -- One live staff session per person: the earlier one (the fixture session) is gone, the new one works.
  select count(*) into n from public.staff_sessions where staff_id = t.id('sAdmin');
  if n <> 1 then raise exception 'FAIL: a person must have one live staff session, found %', n; end if;
  if t.val('authenticated', sid_admin, 'aal2', 'public.staff_id()') is not null then raise exception 'FAIL: the earlier session must stop working when a new one starts'; end if;
  if t.sval('authenticated', sess_new, sid_admin, 'aal2', 'public.staff_id()') is distinct from t.id('sAdmin')::text then raise exception 'FAIL: the new session should work'; end if;
  v := t.call(null, null, null, format('select public.start_staff_session(%L, %L)', pg_temp.cust('uA'), gen_random_uuid()));
  if v <> 'staff_session: not_staff' then raise exception 'FAIL: a customer must not start a staff session: %', v; end if;
  update public.staff_users set active = false where id = t.id('sRev');
  v := t.call(null, null, null, format('select public.start_staff_session(%L, %L)', t.id('uRev'), gen_random_uuid()));
  update public.staff_users set active = true where id = t.id('sRev');
  if v <> 'staff_session: not_staff' then raise exception 'FAIL: a switched-off staff member must not start a session: %', v; end if;
  v := t.call(null, null, null, format('select public.start_staff_session(%L, %L)', null, null));
  if v <> 'staff_session: invalid_session' then raise exception 'FAIL: missing ids must be refused: %', v; end if;
  -- A fresh code on a session whose row had expired restarts it.
  update public.staff_sessions set started_at = now() - interval '5 hours', last_seen_at = now() - interval '5 hours' where session_id = sess_new;
  perform public.start_staff_session(sid_admin, sess_new);
  select count(*) into n from public.staff_sessions where session_id = sess_new and started_at > now() - interval '1 minute' and last_seen_at > now() - interval '1 minute';
  if n <> 1 then raise exception 'FAIL: a fresh code should restart the session'; end if;
  -- Old rows are cleared when a new one starts.
  insert into public.staff_sessions (session_id, staff_id, started_at, last_seen_at) values (sess_old, t.id('sOp2'), now() - interval '4 days', now() - interval '3 days');
  perform public.start_staff_session(sid_op, gen_random_uuid());
  select count(*) into n from public.staff_sessions where session_id = sess_old;
  if n <> 0 then raise exception 'FAIL: old session rows should be cleared'; end if;
  raise notice 'PASS SES-f only the server layer starts a session, only for active staff, it is audited, a fresh code restarts it, and old rows are cleared';

  -- 7. Ending a session removes the row, so a copied token stops working for staff at once.
  if t.val('authenticated', t.id('uOp2'), 'aal2', 'public.staff_id()') is null then raise exception 'FAIL: fixture: the second operator should have a live session'; end if;
  v := t.call('authenticated', t.id('uOp2'), 'aal2', 'select public.end_staff_session()');
  if v <> 'ok' then raise exception 'FAIL: end_staff_session failed: %', v; end if;
  if t.val('authenticated', t.id('uOp2'), 'aal2', 'public.staff_id()') is not null then raise exception 'FAIL: ending a session must stop the token working for staff functions at once'; end if;
  if t.sval('authenticated', sess_new, sid_admin, 'aal2', 'public.staff_id()') is null then raise exception 'FAIL: ending one session must not end another person''s'; end if;
  v := t.call('authenticated', pg_temp.cust('uA'), 'aal1', 'select public.end_staff_session()');
  if v <> 'ok' then raise exception 'FAIL: ending a session is harmless for a customer: %', v; end if;
  v := t.call('anon', null, null, 'select public.end_staff_session()');
  if v not like '%permission denied%' then raise exception 'FAIL: a visitor must not call end_staff_session: %', v; end if;
  raise notice 'PASS SES-g ending a session deletes its row at once, leaves other sessions alone and is harmless for customers';

  -- 8. The table cannot be touched directly by anyone who can sign in.
  for v in select unnest(array['select * from public.staff_sessions', format('insert into public.staff_sessions (session_id, staff_id) values (%L, %L)', gen_random_uuid(), t.id('sAdmin')),
                               'update public.staff_sessions set last_seen_at = now()', 'delete from public.staff_sessions']) loop
    if t.call('authenticated', sid_admin, 'aal2', v) not like '%permission denied%' or t.call('anon', null, null, v) not like '%permission denied%' then
      raise exception 'FAIL: the sessions table must not be reachable directly: %', v;
    end if;
  end loop;
  raise notice 'PASS SES-h nobody can read or write the sessions table directly, so a session can only be changed by the functions';

  -- 8b. A second sign-in ends the first, for that person only.
  perform public.start_staff_session(t.id('uRev'), sess_old);
  v := public.start_staff_session(t.id('uRev'), gen_random_uuid())::text;
  select count(*) into n from public.staff_sessions where staff_id = t.id('sRev');
  if n <> 1 then raise exception 'FAIL: the reviewer should have one live session after signing in twice, found %', n; end if;
  if t.sval('authenticated', sess_old, t.id('uRev'), 'aal2', 'public.staff_id()') is not null then raise exception 'FAIL: the first session must stop working when the person signs in again'; end if;
  if t.sval('authenticated', sess_new, sid_admin, 'aal2', 'public.staff_id()') is null then raise exception 'FAIL: signing in as one person must not end another person''s session'; end if;
  -- The same session proving itself again (a code recheck) keeps working and ends nothing.
  perform public.start_staff_session(sid_admin, sess_new);
  select count(*) into n from public.staff_sessions where staff_id = t.id('sAdmin') and session_id = sess_new;
  if n <> 1 then raise exception 'FAIL: restarting the same session must keep it'; end if;
  select count(*) into n from (select detail from public.audit_log where action = 'staff session started' and entity_id = sess_new order by id desc limit 1) a
   where (a.detail ->> 'other_sessions_ended')::int = 0;
  if n <> 1 then raise exception 'FAIL: restarting the same session must not count itself as another session'; end if;
  raise notice 'PASS SES-j signing in again ends the person''s earlier session and nobody else''s, and a code recheck on the same session keeps it';

  -- 8c. The proof: a sign-in token alone is not enough for a staff function.
  if t.sval('authenticated', sess_new, sid_admin, 'aal2', 'public.staff_id()') is null then raise exception 'FAIL: fixture: a session with its proof should work'; end if;
  if t.sval('authenticated', sess_new, sid_admin, 'aal2', 'public.staff_id()', 0, false) is not null then raise exception 'FAIL: no proof header must give no staff identity'; end if;
  if t.sval('authenticated', sess_new, sid_admin, 'aal2', 'public.staff_id()', 1) is null then raise exception 'FAIL: the previous five-minute bucket should still be accepted'; end if;
  if t.sval('authenticated', sess_new, sid_admin, 'aal2', 'public.staff_id()', 2) is not null then raise exception 'FAIL: a proof two buckets old must be refused'; end if;
  if t.sval('authenticated', sess_new, sid_admin, 'aal2', 'public.staff_id()', -1) is not null then raise exception 'FAIL: a proof from the future must be refused'; end if;
  -- A proof made for another session does not work for this one.
  perform set_config('request.jwt.claims', t.claims(sid_admin, 'aal2'), true);
  perform set_config('request.jwt.claims', json_build_object('sub', sid_admin, 'role', 'authenticated', 'aal', 'aal2', 'session_id', sess_new)::text, true);
  perform set_config('request.headers', json_build_object('x-staff-proof', t.proof(sid_op, 0))::text, true);
  set local role authenticated; v := public.staff_id()::text; reset role;
  perform set_config('request.jwt.claims', '', true); perform set_config('request.headers', '', true);
  if v is not null then raise exception 'FAIL: a proof made for another session must be refused, got %', v; end if;
  -- Garbage in the header, a header that is not JSON, and an empty one.
  for v in select unnest(array['{"x-staff-proof": "nonsense"}', '{"x-staff-proof": ""}', '{"other": "x"}', 'not json', '']) loop
    perform set_config('request.jwt.claims', json_build_object('sub', sid_admin, 'role', 'authenticated', 'aal', 'aal2', 'session_id', sess_new)::text, true);
    perform set_config('request.headers', v, true);
    set local role authenticated; d := null; n := (select count(*) from (select public.staff_id() as x) q where x is not null); reset role;
    perform set_config('request.jwt.claims', '', true); perform set_config('request.headers', '', true);
    if n <> 0 then raise exception 'FAIL: a bad proof header (%) was accepted', v; end if;
  end loop;
  -- The staff functions and the staff row rules refuse a request without proof, even for a live session.
  v := t.sval('authenticated', sess_new, sid_admin, 'aal2', '(select count(*) from public.staff_users)', 0, false);
  if v <> '1' then raise exception 'FAIL: without proof only the person''s own staff record may be seen, saw %', v; end if;
  v := t.sval('authenticated', sess_new, sid_admin, 'aal2', '(select count(*) from public.staff_users)');
  if v <> '4' then raise exception 'FAIL: with proof an admin sees all staff records, saw %', v; end if;
  v := t.sval('authenticated', sess_new, sid_admin, 'aal2', '(select count(*) from public.staff_payment_queue())', 0, false);
  if v not like '%payments: not_allowed%' then raise exception 'FAIL: a staff function must refuse a request without proof: %', v; end if;
  -- Touching reports "proof" for a live session whose request had no proof, and extends nothing.
  update public.staff_sessions set last_seen_at = now() - interval '3 minutes' where session_id = sess_new;
  v := t.sval('authenticated', sess_new, sid_admin, 'aal2', '(select out_live::text || '':'' || out_reason from public.touch_staff_session())', 0, false);
  if v <> 'false:proof' then raise exception 'FAIL: touching without proof should say reason proof, got %', v; end if;
  select last_seen_at into d from public.staff_sessions where session_id = sess_new;
  if d > now() - interval '2 minutes' then raise exception 'FAIL: touching without proof must not extend the session'; end if;
  v := t.sval('authenticated', sess_new, sid_admin, 'aal2', '(select out_live::text || '':'' || out_reason from public.touch_staff_session())');
  if v <> 'true:live' then raise exception 'FAIL: touching with proof should extend, got %', v; end if;
  -- No key in the database means no proof is accepted.
  delete from public.server_secrets where name = 'staff_proof_key';
  if t.sval('authenticated', sess_new, sid_admin, 'aal2', 'public.staff_id()') is not null then raise exception 'FAIL: with no key in the database no proof can be valid'; end if;
  perform set_config('request.headers', json_build_object('x-staff-proof', t.proof(sess_new, 0))::text, true);
  if public.staff_proof_ok(sess_new) is distinct from false then raise exception 'FAIL: with no key the proof check must answer false, not nothing'; end if;
  perform set_config('request.headers', '', true);
  insert into public.server_secrets (name, value) values ('staff_proof_key', 'a-different-key-that-is-at-least-32-chars-long');
  if t.sval('authenticated', sess_new, sid_admin, 'aal2', 'public.staff_id()') is not null then raise exception 'FAIL: a proof made with another key must be refused'; end if;
  delete from public.server_secrets where name = 'staff_proof_key';
  insert into public.server_secrets (name, value) values ('staff_proof_key', 'test-staff-proof-key-0123456789abcdef');
  if t.sval('authenticated', sess_new, sid_admin, 'aal2', 'public.staff_id()') is null then raise exception 'FAIL: restoring the key should restore access'; end if;
  raise notice 'PASS SES-k a staff request needs the server''s proof: no proof, another session''s proof, a stale or future proof, garbage, a missing key or a different key all give no staff identity';

  -- The same calculation as the server's, on a fixed example. The server's test holds the same value.
  v := encode(extensions.hmac('aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee:5718', 'test-staff-proof-key-0123456789abcdef', 'sha256'), 'hex');
  if v <> '3a0bde528b933c184ede8c1c3c622fc079dfbf5159ada7d40a53de8e4e9ec339' then raise exception 'FAIL: the proof calculation differs from the server''s: %', v; end if;
  v := t.call('authenticated', sid_admin, 'aal2', 'select * from public.server_secrets');
  if v not like '%permission denied%' then raise exception 'FAIL: signed-in users must not read the secrets table: %', v; end if;
  v := t.call('anon', null, null, 'select * from public.server_secrets');
  if v not like '%permission denied%' then raise exception 'FAIL: visitors must not read the secrets table: %', v; end if;
  v := t.call('authenticated', sid_admin, 'aal2', format('select public.staff_proof_ok(%L)', sess_new));
  if v not like '%permission denied%' then raise exception 'FAIL: the proof check must not be callable by signed-in users: %', v; end if;
  begin insert into public.server_secrets (name, value) values ('short', 'x'); raise exception 'FAIL: a short secret was accepted'; exception when check_violation then null; end;
  raise notice 'PASS SES-l the proof calculation matches the server''s, and the secrets table and the proof check are closed to signed-in users and visitors';

  -- 9. Settings and the log.
  select count(*) into n from public.app_settings where (key = 'staff_idle_minutes' and value = '10'::jsonb) or (key = 'staff_session_hours' and value = '4'::jsonb);
  if n <> 2 then raise exception 'FAIL: the default settings are missing'; end if;
  select count(*) into n from public.applied_migrations where filename = '20261208000100_staff_session_limits.sql';
  if n <> 1 then raise exception 'FAIL: the migration did not record itself'; end if;
  raise notice 'PASS SES-i the defaults are 10 minutes and 4 hours, and the migration records itself';
end $$;

rollback;
\echo ALL STAFF SESSION TESTS PASSED
