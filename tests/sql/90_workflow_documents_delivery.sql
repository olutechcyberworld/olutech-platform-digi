-- Workflow, documents and delivery tests (patch 0010). One transaction, rolled back at the end.
\set ON_ERROR_STOP on
begin;

create schema t;
create function t.id(n text) returns uuid language sql immutable as $$ select md5(n)::uuid $$;
create function t.claims(uid uuid, aal text) returns text language sql as
  $$ select json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal, 'session_id', uid)::text $$;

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
-- Runs a query that returns one value and gives it back as text (or 'ERROR: ' and the message).
create function t.val(r text, uid uuid, aal text, q text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims', case when uid is null then '' else t.claims(uid, aal) end, true);
  perform set_config('request.headers', case when uid is null then '' else json_build_object('x-staff-proof', t.proof(uid, 0))::text end, true);
  if r is not null then execute format('set local role %I', r); end if;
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
-- A storage path for a ticket, in the shape the functions require.
create function t.path(tk text) returns text language sql as $$ select 'tickets/' || t.id(tk)::text || '/' || gen_random_uuid()::text $$;
create function t.sha() returns text language sql as $$ select repeat('ab', 32) $$;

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
update public.customers set email = 'a@cust.test', email_verified_at = now() where id = pg_temp.cust('uA');
update public.customers set email = 'b@cust.test', email_verified_at = null  where id = pg_temp.cust('uB');

insert into public.services (id, category_id, slug, service_class, status)
  select t.id('svc'), id, 'wf-cv', 'remote', 'draft' from public.service_categories where slug = 'cvs-and-letters';
insert into public.service_versions (id, service_id, version_number, created_by, form_schema, pricing_rules, delivery_mode, grace_days) values
  (t.id('v1'), t.id('svc'), 1, t.id('sAdmin'),
   '{"version":1,"sections":[{"key":"s","fields":[
       {"key":"full_name","type":"text"},
       {"key":"job_advert","type":"file","accept":["application/pdf","image/png"],"maxFiles":1,"maxBytes":1000},
       {"key":"existing_cv","type":"file","accept":["application/pdf"],"maxFiles":2,"maxBytes":5242880},
       {"key":"bulk","type":"file","accept":["application/pdf"],"maxFiles":50,"maxBytes":5242880},
       {"key":"extra_revisions","type":"number"}]}]}'::jsonb,
   '{"includedRevisions": 2}'::jsonb, 'attachment', 14),
  (t.id('v2'), t.id('svc'), 2, t.id('sAdmin'), '{"version":1,"sections":[]}'::jsonb, '{"includedRevisions": 2}'::jsonb, 'expiring_link', 7);

insert into public.tickets (id, ticket_type, customer_id, service_version_id, status, current_stage, assignee_id) values
  (t.id('tkA'),   'service_request', pg_temp.cust('uA'), t.id('v1'), 'awaiting_payment', 'payment', null),
  (t.id('tkW'),   'service_request', pg_temp.cust('uA'), t.id('v1'), 'in_progress', 'paid', t.id('sOp1')),
  (t.id('tkW2'),  'service_request', pg_temp.cust('uA'), t.id('v1'), 'in_progress', 'paid', t.id('sOp2')),
  (t.id('tkB'),   'service_request', pg_temp.cust('uB'), t.id('v1'), 'in_progress', 'paid', t.id('sOp1')),
  (t.id('tkL'),   'service_request', pg_temp.cust('uA'), t.id('v2'), 'in_progress', 'paid', t.id('sOp1')),
  (t.id('tkX'),   'service_request', pg_temp.cust('uA'), t.id('v1'), 'in_progress', 'paid', t.id('sOp1')),
  (t.id('tkDone'),'service_request', pg_temp.cust('uA'), t.id('v1'), 'completed', 'completed', t.id('sOp1')),
  (t.id('tkU'),   'service_request', pg_temp.cust('uA'), t.id('v1'), 'in_progress', 'paid', null);
insert into public.ticket_answers (ticket_id, field_key, is_sensitive, value, ciphertext, key_id) values
  (t.id('tkW'), 'full_name', false, '"Ada Test"'::jsonb, null, null),
  (t.id('tkW'), 'extra_revisions', false, '1'::jsonb, null, null),
  (t.id('tkW'), 'referees', true, null, '\xdeadbeef'::bytea, 'k1'),
  (t.id('tkX'), 'extra_revisions', false, '0'::jsonb, null, null);

do $$
declare
  n int; n2 int; n3 int; v text; q text; r text; doc_a uuid; doc_b uuid; del1 uuid; del2 uuid; due timestamptz; docs jsonb; big int := 15 * 1024 * 1024;
  d_w uuid; d_w2 uuid; d_x uuid; d_down uuid; task uuid; user_path text;
begin
  -- ===================================================================================================================
  -- 1. Customer uploads
  -- ===================================================================================================================
  user_path := t.path('tkA');
  v := t.val('service_role', null, null, format('public.register_upload(%L, ''%s'', ''job_advert'', %L, ''advert.pdf'', ''application/pdf'', 500, %L)', pg_temp.cust('uA'), (select reference from public.tickets where id = t.id('tkA')), user_path, t.sha()));
  doc_a := v::uuid;
  select count(*) into n from public.documents where id = doc_a and kind = 'upload' and field_key = 'job_advert' and storage_path = user_path and original_filename = 'advert.pdf' and checksum_sha256 = t.sha();
  if n <> 1 then raise exception 'FAIL: the upload was not recorded as given'; end if;
  select count(*) into n from public.ticket_events where ticket_id = t.id('tkA') and event_type = 'upload_added' and visible_to_customer and payload::text not like '%advert.pdf%';
  if n <> 1 then raise exception 'FAIL: the upload event is missing or carries the file name'; end if;
  select count(*) into n from public.audit_log where action = 'upload file' and entity_id = doc_a and actor_type = 'customer';
  if n <> 1 then raise exception 'FAIL: the upload is not audited'; end if;
  raise notice 'PASS WF-a a customer upload is recorded with its checksum, evented without the file name, and audited';

  for q, r in
    select * from (values
      (format('select public.register_upload(%L, %L, ''job_advert'', %L, ''a.pdf'', ''application/pdf'', 10, %L)', pg_temp.cust('uB'), (select reference from public.tickets where id = t.id('tkA')), t.path('tkA'), t.sha()), 'register_upload: ticket_not_found'),
      (format('select public.register_upload(null, %L, ''job_advert'', %L, ''a.pdf'', ''application/pdf'', 10, %L)', (select reference from public.tickets where id = t.id('tkA')), t.path('tkA'), t.sha()), 'register_upload: customer_not_found'),
      (format('select public.register_upload(%L, ''DH-NOPE1'', ''job_advert'', %L, ''a.pdf'', ''application/pdf'', 10, %L)', pg_temp.cust('uA'), t.path('tkA'), t.sha()), 'register_upload: ticket_not_found'),
      (format('select public.register_upload(%L, %L, ''full_name'', %L, ''a.pdf'', ''application/pdf'', 10, %L)', pg_temp.cust('uA'), (select reference from public.tickets where id = t.id('tkA')), t.path('tkA'), t.sha()), 'register_upload: unknown_field'),
      (format('select public.register_upload(%L, %L, ''nope'', %L, ''a.pdf'', ''application/pdf'', 10, %L)', pg_temp.cust('uA'), (select reference from public.tickets where id = t.id('tkA')), t.path('tkA'), t.sha()), 'register_upload: unknown_field'),
      (format('select public.register_upload(%L, %L, ''existing_cv'', %L, ''a.gif'', ''image/gif'', 10, %L)', pg_temp.cust('uA'), (select reference from public.tickets where id = t.id('tkA')), t.path('tkA'), t.sha()), 'register_upload: type_not_allowed'),
      (format('select public.register_upload(%L, %L, ''existing_cv'', %L, ''a.pdf'', null, 10, %L)', pg_temp.cust('uA'), (select reference from public.tickets where id = t.id('tkA')), t.path('tkA'), t.sha()), 'register_upload: type_not_allowed'),
      (format('select public.register_upload(%L, %L, ''job_advert'', %L, ''a.pdf'', ''application/pdf'', 1001, %L)', pg_temp.cust('uA'), (select reference from public.tickets where id = t.id('tkA')), t.path('tkA'), t.sha()), 'register_upload: too_large'),
      (format('select public.register_upload(%L, %L, ''existing_cv'', %L, ''a.pdf'', ''application/pdf'', 0, %L)', pg_temp.cust('uA'), (select reference from public.tickets where id = t.id('tkA')), t.path('tkA'), t.sha()), 'register_upload: empty_file'),
      (format('select public.register_upload(%L, %L, ''job_advert'', %L, ''second.pdf'', ''application/pdf'', 10, %L)', pg_temp.cust('uA'), (select reference from public.tickets where id = t.id('tkA')), t.path('tkA'), t.sha()), 'register_upload: too_many_files'),
      (format('select public.register_upload(%L, %L, ''existing_cv'', %L, ''a/b.pdf'', ''application/pdf'', 10, %L)', pg_temp.cust('uA'), (select reference from public.tickets where id = t.id('tkA')), t.path('tkA'), t.sha()), 'register_upload: invalid_filename'),
      (format('select public.register_upload(%L, %L, ''existing_cv'', %L, '''', ''application/pdf'', 10, %L)', pg_temp.cust('uA'), (select reference from public.tickets where id = t.id('tkA')), t.path('tkA'), t.sha()), 'register_upload: invalid_filename'),
      (format('select public.register_upload(%L, %L, ''existing_cv'', %L, ''a.pdf'', ''application/pdf'', 10, ''xyz'')', pg_temp.cust('uA'), (select reference from public.tickets where id = t.id('tkA')), t.path('tkA')), 'register_upload: invalid_checksum'),
      (format('select public.register_upload(%L, %L, ''existing_cv'', %L, ''a.pdf'', ''application/pdf'', 10, %L)', pg_temp.cust('uA'), (select reference from public.tickets where id = t.id('tkA')), t.path('tkW'), t.sha()), 'register_upload: invalid_path'),
      (format('select public.register_upload(%L, %L, ''existing_cv'', ''tickets/x/y'', ''a.pdf'', ''application/pdf'', 10, %L)', pg_temp.cust('uA'), (select reference from public.tickets where id = t.id('tkA')), t.sha()), 'register_upload: invalid_path'),
      (format('select public.register_upload(%L, %L, ''existing_cv'', null, ''a.pdf'', ''application/pdf'', 10, %L)', pg_temp.cust('uA'), (select reference from public.tickets where id = t.id('tkA')), t.sha()), 'register_upload: invalid_path'),
      (format('select public.register_upload(%L, %L, ''existing_cv'', %L, ''a.pdf'', ''application/pdf'', 10, %L)', pg_temp.cust('uA'), (select reference from public.tickets where id = t.id('tkDone')), t.path('tkDone'), t.sha()), 'register_upload: uploads_closed')
    ) x(q, r)
  loop
    v := t.call(null, null, null, q);
    if v is distinct from r then raise exception 'FAIL: expected % but got % for %', r, v, q; end if;
  end loop;
  select count(*) into n from public.documents where ticket_id = t.id('tkA');
  if n <> 1 then raise exception 'FAIL: a rejected upload was stored (% documents)', n; end if;
  raise notice 'PASS WF-b seventeen bad uploads (foreign, unknown field, type, size, count, name, checksum, path, closed) are each rejected and nothing is stored';

  -- the field limit (two existing CVs), then the cap of twelve files on the whole ticket
  for n in 1..2 loop
    perform public.register_upload(pg_temp.cust('uA'), (select reference from public.tickets where id = t.id('tkA')), 'existing_cv', t.path('tkA'), 'cv' || n || '.pdf', 'application/pdf', 10, t.sha());
  end loop;
  v := t.call(null, null, null, format('select public.register_upload(%L, %L, ''existing_cv'', %L, ''cv3.pdf'', ''application/pdf'', 10, %L)', pg_temp.cust('uA'), (select reference from public.tickets where id = t.id('tkA')), t.path('tkA'), t.sha()));
  if v <> 'register_upload: too_many_files' then raise exception 'FAIL: a third file for a two-file question must be refused: %', v; end if;
  raise notice 'PASS WF-c the number of files a question allows is enforced';
  for n in 1..9 loop
    perform public.register_upload(pg_temp.cust('uA'), (select reference from public.tickets where id = t.id('tkA')), 'bulk', t.path('tkA'), 'b' || n || '.pdf', 'application/pdf', 10, t.sha());
  end loop;
  v := t.call(null, null, null, format('select public.register_upload(%L, %L, ''bulk'', %L, ''b10.pdf'', ''application/pdf'', 10, %L)', pg_temp.cust('uA'), (select reference from public.tickets where id = t.id('tkA')), t.path('tkA'), t.sha()));
  select count(*) into n from public.documents where ticket_id = t.id('tkA') and kind = 'upload' and deleted_at is null;
  if v <> 'register_upload: too_many_files' or n <> 12 then raise exception 'FAIL: the cap of twelve uploads per ticket did not hold (%, % files)', v, n; end if;
  raise notice 'PASS WF-c2 a ticket never holds more than twelve uploads, whatever one question allows';

  v := t.call('authenticated', t.id('uA'), 'aal1', format('select public.register_upload(%L, %L, ''existing_cv'', %L, ''a.pdf'', ''application/pdf'', 10, %L)', pg_temp.cust('uA'), (select reference from public.tickets where id = t.id('tkA')), t.path('tkA'), t.sha()));
  if v not like '%permission denied%' then raise exception 'FAIL: a signed-in customer called register_upload directly: %', v; end if;
  v := t.call('anon', null, null, 'select public.remove_upload(gen_random_uuid(), gen_random_uuid())');
  if v not like '%permission denied%' then raise exception 'FAIL: a visitor called remove_upload: %', v; end if;
  v := t.call('authenticated', t.id('uA'), 'aal1', format('insert into public.documents (ticket_id, kind) values (%L, ''upload'')', t.id('tkA')));
  if v not like '%permission denied%' then raise exception 'FAIL: a customer inserted a document directly: %', v; end if;
  raise notice 'PASS WF-d uploads are for the server layer only: no direct call and no direct insert';

  -- removing an upload
  v := t.val('service_role', null, null, format('public.remove_upload(%L, %L)', pg_temp.cust('uB'), doc_a));
  if v <> 'ERROR: remove_upload: document_not_found' then raise exception 'FAIL: another customer removed an upload: %', v; end if;
  v := t.val('service_role', null, null, format('public.remove_upload(%L, %L)', pg_temp.cust('uA'), doc_a));
  if v <> user_path then raise exception 'FAIL: remove_upload should return the storage path to delete, got %', v; end if;
  select count(*) into n from public.documents where id = doc_a and deleted_at is not null and storage_path is null and original_filename is null;
  if n <> 1 then raise exception 'FAIL: the removed upload still holds its path or name'; end if;
  v := t.val('service_role', null, null, format('public.remove_upload(%L, %L)', pg_temp.cust('uA'), doc_a));
  if v <> 'ERROR: remove_upload: document_not_found' then raise exception 'FAIL: a removed upload was removed twice: %', v; end if;
  raise notice 'PASS WF-e a customer can remove their own upload once, and the path comes back for deletion';

  -- ===================================================================================================================
  -- 2. Who may use the staff work functions
  -- ===================================================================================================================
  for q in select unnest(array['select * from public.staff_work_queue()', 'select public.staff_ticket_detail(''DH-X'')',
      'select * from public.staff_deletion_tasks()', 'select public.remove_deliverable(gen_random_uuid())',
      'select * from public.authorize_file_download(gen_random_uuid())', 'select * from public.begin_delivery(gen_random_uuid())'])
  loop
    if t.call('authenticated', t.id('uA'), 'aal2', q) <> 'workflow: not_allowed'
       or t.call('authenticated', t.id('uOp1'), 'aal1', q) <> 'workflow: not_allowed'
       or t.call('authenticated', t.id('uRev'), 'aal2', q) <> 'workflow: not_allowed' then
      raise exception 'FAIL: a customer, an unverified operator or a reviewer reached %', q;
    end if;
    if t.call('anon', null, null, q) not like '%permission denied%' then raise exception 'FAIL: a visitor reached %', q; end if;
  end loop;
  v := t.call('authenticated', t.id('uOp1'), 'aal2', 'select public.revisions_allowed(gen_random_uuid())');
  if v not like '%permission denied%' then raise exception 'FAIL: the internal helper is callable: %', v; end if;
  v := t.call('authenticated', t.id('uOp1'), 'aal2', format('update public.documents set kind = ''upload'' where ticket_id = %L', t.id('tkW')));
  if v not like '%permission denied%' then raise exception 'FAIL: staff changed a document directly: %', v; end if;
  raise notice 'PASS WF-f customers, unverified staff, reviewers and visitors cannot use the staff work functions, and the table is closed';

  -- the queue: an operator sees own and unassigned, never another operator's; an admin sees all
  v := t.val('authenticated', t.id('uOp1'), 'aal2', '(select string_agg(ticket_reference, '','' order by ticket_reference) from public.staff_work_queue())');
  select string_agg(reference, ',' order by reference) into q from public.tickets where id in (t.id('tkW'), t.id('tkB'), t.id('tkL'), t.id('tkX'), t.id('tkU'));
  if v is distinct from q then raise exception 'FAIL: operator one should see their own and unassigned tickets, saw % but expected %', v, q; end if;
  v := t.val('authenticated', t.id('uAdmin'), 'aal2', '(select count(*) from public.staff_work_queue())');
  if v <> '6' then raise exception 'FAIL: an admin should see all six tickets in work, saw %', v; end if;
  v := t.val('authenticated', t.id('uOp1'), 'aal2', format('(select revisions_allowed from public.staff_work_queue() where ticket_reference = %L)', (select reference from public.tickets where id = t.id('tkW'))));
  if v <> '3' then raise exception 'FAIL: two included revisions plus one extra should be 3, saw %', v; end if;
  raise notice 'PASS WF-g the work queue shows an operator their own and unassigned tickets, an admin all, with the revisions allowed';

  -- the detail: plain answers, sensitive field names but no values, files, and an audit row
  v := t.val('authenticated', t.id('uOp1'), 'aal2', format('public.staff_ticket_detail(%L)', (select reference from public.tickets where id = t.id('tkW'))));
  if v ilike '%deadbeef%' or v like '%\\x%' then raise exception 'FAIL: the detail leaked a sensitive value'; end if;
  if v not like '%Ada Test%' or v not like '%"sensitive_fields": ["referees"]%' then raise exception 'FAIL: the detail should show plain answers and sensitive field names: %', v; end if;
  select count(*) into n from public.audit_log where action = 'view ticket' and entity_id = t.id('tkW') and actor_id = t.id('sOp1');
  if n <> 1 then raise exception 'FAIL: viewing a ticket is not audited'; end if;
  v := t.val('authenticated', t.id('uOp1'), 'aal2', format('public.staff_ticket_detail(%L)', (select reference from public.tickets where id = t.id('tkW2'))));
  if v <> 'ERROR: workflow: not_your_ticket' then raise exception 'FAIL: an operator saw another operator''s ticket: %', v; end if;
  v := t.val('authenticated', t.id('uOp1'), 'aal2', 'public.staff_ticket_detail(''DH-NOPE1'')');
  if v <> 'ERROR: workflow: ticket_not_found' then raise exception 'FAIL: an unknown ticket should not be found: %', v; end if;
  v := t.val('authenticated', t.id('uAdmin'), 'aal2', format('public.staff_ticket_detail(%L)', (select reference from public.tickets where id = t.id('tkW2'))));
  if v like 'ERROR%' then raise exception 'FAIL: an admin could not open any ticket: %', v; end if;
  raise notice 'PASS WF-h the ticket detail shows plain answers and the names of sensitive fields only, is audited, and respects ownership';

  -- ===================================================================================================================
  -- 3. Deliverables
  -- ===================================================================================================================
  d_w := t.val('authenticated', t.id('uOp1'), 'aal2', format('public.register_deliverable(%L, %L, ''Ada CV.docx'', ''application/vnd.openxmlformats-officedocument.wordprocessingml.document'', 40000, %L)', t.id('tkW'), t.path('tkW'), t.sha()))::uuid;
  select count(*) into n from public.documents where id = d_w and kind = 'deliverable' and checksum_sha256 = t.sha();
  if n <> 1 then raise exception 'FAIL: the deliverable was not recorded'; end if;
  select count(*) into n from public.ticket_events where ticket_id = t.id('tkW') and event_type = 'deliverable_added' and not visible_to_customer;
  select count(*) into n2 from public.audit_log where action = 'add deliverable' and entity_id = d_w;
  if n <> 1 or n2 <> 1 then raise exception 'FAIL: the deliverable is not evented privately and audited'; end if;
  raise notice 'PASS WF-i an operator can add a deliverable to their own ticket, privately evented and audited';

  for q, r in
    select * from (values
      (format('select public.register_deliverable(%L, %L, ''a.gif'', ''image/gif'', 10, %L)', t.id('tkW'), t.path('tkW'), t.sha()), 'workflow: type_not_allowed'),
      (format('select public.register_deliverable(%L, %L, ''a.pdf'', ''application/pdf'', 0, %L)', t.id('tkW'), t.path('tkW'), t.sha()), 'workflow: empty_file'),
      (format('select public.register_deliverable(%L, %L, ''a.pdf'', ''application/pdf'', %s, %L)', t.id('tkW'), t.path('tkW'), 15 * 1024 * 1024 + 1, t.sha()), 'workflow: too_large'),
      (format('select public.register_deliverable(%L, %L, ''a.pdf'', ''application/pdf'', %s, %L)', t.id('tkW'), t.path('tkW'), 15 * 1024 * 1024, t.sha()), 'ok'),
      (format('select public.register_deliverable(%L, %L, ''b.pdf'', ''application/pdf'', %s, %L)', t.id('tkW'), t.path('tkW'), 6 * 1024 * 1024, t.sha()), 'workflow: attachments_too_large'),
      (format('select public.register_deliverable(%L, %L, ''a/b.pdf'', ''application/pdf'', 10, %L)', t.id('tkW'), t.path('tkW'), t.sha()), 'workflow: invalid_filename'),
      (format('select public.register_deliverable(%L, %L, ''a.pdf'', ''application/pdf'', 10, ''zz'')', t.id('tkW'), t.path('tkW')), 'workflow: invalid_checksum'),
      (format('select public.register_deliverable(%L, %L, ''a.pdf'', ''application/pdf'', 10, %L)', t.id('tkW'), t.path('tkX'), t.sha()), 'workflow: invalid_path'),
      (format('select public.register_deliverable(%L, %L, ''a.pdf'', ''application/pdf'', 10, %L)', t.id('tkW2'), t.path('tkW2'), t.sha()), 'workflow: not_your_ticket'),
      (format('select public.register_deliverable(%L, %L, ''a.pdf'', ''application/pdf'', 10, %L)', t.id('tkA'), t.path('tkA'), t.sha()), 'workflow: not_in_work'),
      (format('select public.register_deliverable(%L, %L, ''a.pdf'', ''application/pdf'', 10, %L)', t.id('tkDone'), t.path('tkDone'), t.sha()), 'workflow: not_in_work'),
      (format('select public.register_deliverable(%L, %L, ''a.pdf'', ''application/pdf'', 10, %L)', gen_random_uuid(), t.path('tkW'), t.sha()), 'workflow: ticket_not_found')
    ) x(q, r)
  loop
    v := t.call('authenticated', t.id('uOp1'), 'aal2', q);
    if v is distinct from r then raise exception 'FAIL: expected % but got % for %', r, v, q; end if;
  end loop;
  select count(*) into n from public.documents where ticket_id = t.id('tkW') and kind = 'deliverable' and deleted_at is null;
  if n <> 2 then raise exception 'FAIL: expected 2 live deliverables (the small one and the 15 MiB one), found %', n; end if;
  raise notice 'PASS WF-j twelve bad deliverables (type, size, the 20 MiB email limit, name, checksum, path, owner, stage) are each rejected';

  -- remove: the big one, so the ticket is back under the email limit
  select id into d_w2 from public.documents where ticket_id = t.id('tkW') and kind = 'deliverable' and size_bytes = big and deleted_at is null;
  v := t.val('authenticated', t.id('uOp2'), 'aal2', format('public.remove_deliverable(%L)', d_w2));
  if v <> 'ERROR: workflow: not_your_ticket' then raise exception 'FAIL: another operator removed a deliverable: %', v; end if;
  v := t.val('authenticated', t.id('uOp1'), 'aal2', format('public.remove_deliverable(%L)', d_w2));
  if v not like 'tickets/%' then raise exception 'FAIL: remove_deliverable should return the path: %', v; end if;
  select count(*) into n from public.documents where id = d_w2 and deleted_at is not null and storage_path is null;
  if n <> 1 then raise exception 'FAIL: the removed deliverable still holds its path'; end if;
  raise notice 'PASS WF-k a deliverable can be removed by its operator only, and its path comes back for deletion';

  -- downloads are audited, and only for files the staff member may reach
  select id into d_down from public.documents where ticket_id = t.id('tkW') and kind = 'deliverable' and deleted_at is null limit 1;
  v := t.val('authenticated', t.id('uOp1'), 'aal2', format('(select out_filename from public.authorize_file_download(%L))', d_down));
  if v <> 'Ada CV.docx' then raise exception 'FAIL: the download was not authorised: %', v; end if;
  select count(*) into n from public.audit_log where action = 'download file' and entity_id = d_down and actor_id = t.id('sOp1');
  if n <> 1 then raise exception 'FAIL: a download left no audit row'; end if;
  v := t.val('authenticated', t.id('uOp2'), 'aal2', format('(select out_filename from public.authorize_file_download(%L))', d_down));
  if v <> 'ERROR: workflow: not_your_ticket' then raise exception 'FAIL: another operator downloaded the file: %', v; end if;
  v := t.val('authenticated', t.id('uOp1'), 'aal2', format('(select out_filename from public.authorize_file_download(%L))', d_w2));
  if v <> 'ERROR: workflow: document_not_found' then raise exception 'FAIL: a deleted file could be downloaded: %', v; end if;
  select count(*) into n from public.audit_log where action = 'download file';
  if n <> 1 then raise exception 'FAIL: refused downloads must not look like downloads, found % rows', n; end if;
  raise notice 'PASS WF-l a download is audited before it is allowed, refused for another operator, and impossible for a deleted file';

  -- ===================================================================================================================
  -- 4. Delivery
  -- ===================================================================================================================
  for q, r in
    select * from (values
      (format('select * from public.begin_delivery(%L)', t.id('tkX')), 'workflow: no_deliverable'),
      (format('select * from public.begin_delivery(%L)', t.id('tkW2')), 'workflow: not_your_ticket'),
      (format('select * from public.begin_delivery(%L)', t.id('tkA')), 'workflow: not_in_work'),
      (format('select * from public.begin_delivery(%L)', gen_random_uuid()), 'workflow: ticket_not_found')
    ) x(q, r)
  loop
    v := t.call('authenticated', t.id('uOp1'), 'aal2', q);
    if v is distinct from r then raise exception 'FAIL: expected % but got % for %', r, v, q; end if;
  end loop;
  -- no verified email for the customer of tkB, and an unsupported delivery mode for tkL
  insert into public.documents (ticket_id, kind, storage_path, original_filename, mime_type, size_bytes, checksum_sha256) values
    (t.id('tkB'), 'deliverable', t.path('tkB'), 'b.pdf', 'application/pdf', 10, t.sha()),
    (t.id('tkL'), 'deliverable', t.path('tkL'), 'l.pdf', 'application/pdf', 10, t.sha());
  v := t.call('authenticated', t.id('uOp1'), 'aal2', format('select * from public.begin_delivery(%L)', t.id('tkB')));
  if v <> 'workflow: no_verified_email' then raise exception 'FAIL: delivery to an unverified email must be refused: %', v; end if;
  v := t.call('authenticated', t.id('uOp1'), 'aal2', format('select * from public.begin_delivery(%L)', t.id('tkL')));
  if v <> 'workflow: delivery_mode_not_supported' then raise exception 'FAIL: an expiring-link service must fail closed until that mode is built: %', v; end if;
  raise notice 'PASS WF-m delivery is refused with no deliverable, for another operator, outside work, to an unverified email, and for a delivery mode that is not built';

  v := t.val('authenticated', t.id('uOp1'), 'aal2', format('(select out_customer_email || ''|'' || out_grace_days || ''|'' || jsonb_array_length(out_documents) from public.begin_delivery(%L))', t.id('tkW')));
  if v <> 'a@cust.test|14|1' then raise exception 'FAIL: begin_delivery returned %', v; end if;
  select id into del1 from public.deliveries where ticket_id = t.id('tkW');
  select count(*) into n from public.deliveries where ticket_id = t.id('tkW') and status = 'queued';
  if n <> 1 then raise exception 'FAIL: one queued delivery expected'; end if;
  select count(*) into n from public.tickets where id = t.id('tkW') and status = 'in_progress';
  if n <> 1 then raise exception 'FAIL: starting a delivery must not mark the ticket delivered'; end if;
  perform t.call('authenticated', t.id('uOp1'), 'aal2', format('select * from public.begin_delivery(%L)', t.id('tkW')));
  select count(*) into n from public.deliveries where ticket_id = t.id('tkW');
  if n <> 1 then raise exception 'FAIL: a second begin must reuse the same delivery, found % rows', n; end if;
  raise notice 'PASS WF-n beginning a delivery returns the address and files, leaves the ticket in work, and is repeatable under one record';

  -- finish: only the server layer, never from a staff session
  v := t.call('authenticated', t.id('uOp1'), 'aal2', format('select public.finish_delivery(%L, %L, true, ''msg'', null)', del1, t.id('sOp1')));
  if v not like '%permission denied%' then raise exception 'FAIL: a staff session marked a delivery finished: %', v; end if;
  -- a failed send changes the record and nothing else
  v := t.val('service_role', null, null, format('public.finish_delivery(%L, %L, false, null, %L)', del1, t.id('sOp1'), repeat('x', 300)));
  select count(*) into n from public.deliveries where id = del1 and status = 'failed' and attempts = 1 and length(last_error) = 100;
  if v is not null or n <> 1 then raise exception 'FAIL: a failed send should record the failure with a short code: %', v; end if;
  select count(*) into n from public.tickets where id = t.id('tkW') and status = 'in_progress' and delivered_at is null and purge_due_at is null;
  select count(*) into n2 from public.reminders where ticket_id = t.id('tkW');
  if n <> 1 or n2 <> 0 then raise exception 'FAIL: a failed send must not start the grace period'; end if;
  perform t.call('authenticated', t.id('uOp1'), 'aal2', format('select * from public.begin_delivery(%L)', t.id('tkW')));
  select count(*) into n from public.deliveries where ticket_id = t.id('tkW') and id = del1 and status = 'queued';
  if n <> 1 then raise exception 'FAIL: the retry should reuse the failed delivery, so its idempotency key is unchanged'; end if;
  raise notice 'PASS WF-o only the server layer can finish a delivery; a failed send is recorded, starts no clock and is retried under the same record';

  -- a successful send starts the grace period
  v := t.val('service_role', null, null, format('public.finish_delivery(%L, %L, true, ''prov-1'', null)', del1, t.id('sOp1')));
  due := v::timestamptz;
  select count(*) into n from public.tickets where id = t.id('tkW') and status = 'delivered' and current_stage = 'delivered' and delivered_at is not null
     and purge_due_at between now() + interval '13 days 23 hours' and now() + interval '14 days 1 hour';
  if n <> 1 then raise exception 'FAIL: delivery should start the 14 day grace period'; end if;
  select count(*) into n from public.deliveries where id = del1 and status = 'sent' and attempts = 2 and provider_message_id = 'prov-1' and last_error is null and sent_at is not null;
  if n <> 1 then raise exception 'FAIL: the delivery record is wrong after a send'; end if;
  select count(*) into n from public.reminders where ticket_id = t.id('tkW') and status = 'scheduled'
     and ((kind = 'deletion_warning_1' and scheduled_for = due - interval '3 days') or (kind = 'deletion_warning_2' and scheduled_for = due - interval '1 day') or (kind = 'post_deletion_notice' and scheduled_for = due));
  if n <> 3 then raise exception 'FAIL: three reminders should be scheduled from the deletion date, found %', n; end if;
  select count(*) into n from public.deletion_tasks where ticket_id = t.id('tkW') and status = 'open' and due_at = due and assigned_staff_id = t.id('sOp1');
  if n <> 1 then raise exception 'FAIL: a staff deletion task should be due with the deletion'; end if;
  select count(*) into n from public.ticket_events where ticket_id = t.id('tkW') and event_type = 'delivered' and visible_to_customer;
  if n <> 1 then raise exception 'FAIL: the delivered event is missing'; end if;
  v := t.val('service_role', null, null, format('public.finish_delivery(%L, %L, true, ''prov-2'', null)', del1, t.id('sOp1')));
  if v <> 'ERROR: workflow: delivery_not_open' then raise exception 'FAIL: a sent delivery was finished twice: %', v; end if;
  raise notice 'PASS WF-p a recorded send marks the ticket delivered and starts the grace period, the three reminders and the staff deletion task';

  -- ===================================================================================================================
  -- 5. Revisions
  -- ===================================================================================================================
  for q, r in
    select * from (values
      (format('select public.request_revision(%L, %L, ''nope'')', pg_temp.cust('uA'), (select reference from public.tickets where id = t.id('tkW'))), 'request_revision: invalid_note'),
      (format('select public.request_revision(%L, %L, %L)', pg_temp.cust('uA'), (select reference from public.tickets where id = t.id('tkW')), repeat('x', 2001)), 'request_revision: invalid_note'),
      (format('select public.request_revision(%L, %L, ''Please fix the dates'')', pg_temp.cust('uB'), (select reference from public.tickets where id = t.id('tkW'))), 'request_revision: ticket_not_found'),
      (format('select public.request_revision(null, %L, ''Please fix the dates'')', (select reference from public.tickets where id = t.id('tkW'))), 'request_revision: customer_not_found'),
      (format('select public.request_revision(%L, %L, ''Please fix the dates'')', pg_temp.cust('uA'), (select reference from public.tickets where id = t.id('tkX'))), 'request_revision: not_delivered')
    ) x(q, r)
  loop
    v := t.call(null, null, null, q);
    if v is distinct from r then raise exception 'FAIL: expected % but got % for %', r, v, q; end if;
  end loop;
  v := t.call('authenticated', t.id('uA'), 'aal1', format('select public.request_revision(%L, %L, ''Please fix the dates'')', pg_temp.cust('uA'), (select reference from public.tickets where id = t.id('tkW'))));
  if v not like '%permission denied%' then raise exception 'FAIL: a customer called request_revision directly: %', v; end if;

  v := t.val('service_role', null, null, format('public.request_revision(%L, %L, ''Please fix the dates in my work history'')', pg_temp.cust('uA'), (select reference from public.tickets where id = t.id('tkW'))));
  if v <> '2' then raise exception 'FAIL: with 3 allowed, using one should leave 2, got %', v; end if;
  select count(*) into n from public.tickets where id = t.id('tkW') and status = 'in_progress' and current_stage = 'revision' and revisions_used = 1 and purge_due_at is null;
  if n <> 1 then raise exception 'FAIL: a revision should return the ticket to work and stop the deletion clock'; end if;
  select count(*) into n from public.reminders where ticket_id = t.id('tkW') and status = 'scheduled';
  if n <> 0 then raise exception 'FAIL: reminders must stop while the ticket is back in work'; end if;
  select count(*) into n from public.ticket_events where ticket_id = t.id('tkW') and event_type = 'revision_requested' and visible_to_customer and payload ->> 'note' like 'Please fix%';
  if n <> 1 then raise exception 'FAIL: the revision note must reach the operator through the timeline'; end if;
  raise notice 'PASS WF-q a revision returns the ticket to work, stops the deletion clock and reminders, and carries the note to the operator';

  -- the operator sees the note, delivers again, and the clock restarts
  v := t.val('authenticated', t.id('uOp1'), 'aal2', format('public.staff_ticket_detail(%L)', (select reference from public.tickets where id = t.id('tkW'))));
  if v not like '%Please fix the dates in my work history%' then raise exception 'FAIL: the operator cannot see the revision note'; end if;
  perform t.call('authenticated', t.id('uOp1'), 'aal2', format('select * from public.begin_delivery(%L)', t.id('tkW')));
  select count(*) into n from public.deliveries where ticket_id = t.id('tkW');
  if n <> 2 then raise exception 'FAIL: a second round should be a new delivery record (the first was sent), found %', n; end if;
  select id into del2 from public.deliveries where ticket_id = t.id('tkW') and status = 'queued';
  perform t.val('service_role', null, null, format('public.finish_delivery(%L, %L, true, ''prov-3'', null)', del2, t.id('sOp1')));
  select count(*) into n from public.tickets where id = t.id('tkW') and status = 'delivered' and purge_due_at is not null;
  select count(*) into n2 from public.reminders where ticket_id = t.id('tkW') and status = 'scheduled';
  select count(*) into n3 from public.deletion_tasks where ticket_id = t.id('tkW') and status = 'open';
  if n <> 1 or n2 <> 3 or n3 <> 1 then raise exception 'FAIL: the second delivery should restart the clock, the reminders and the task'; end if;
  raise notice 'PASS WF-r the second delivery is a new record and restarts the grace period, the reminders and the deletion task';

  -- the allowance: 3 here (2 included + 1 bought). Use two more, then the next is refused.
  perform t.val('service_role', null, null, format('public.request_revision(%L, %L, ''Second change: add my NYSC number'')', pg_temp.cust('uA'), (select reference from public.tickets where id = t.id('tkW'))));
  update public.tickets set status = 'delivered', current_stage = 'delivered', purge_due_at = now() + interval '5 days' where id = t.id('tkW');
  v := t.val('service_role', null, null, format('public.request_revision(%L, %L, ''Third change: new photo'')', pg_temp.cust('uA'), (select reference from public.tickets where id = t.id('tkW'))));
  if v <> '0' then raise exception 'FAIL: the third revision should leave none, got %', v; end if;
  update public.tickets set status = 'delivered', current_stage = 'delivered', purge_due_at = now() + interval '5 days' where id = t.id('tkW');
  v := t.val('service_role', null, null, format('public.request_revision(%L, %L, ''A fourth change please'')', pg_temp.cust('uA'), (select reference from public.tickets where id = t.id('tkW'))));
  if v <> 'ERROR: request_revision: revisions_used_up' then raise exception 'FAIL: revisions beyond the allowance must be refused: %', v; end if;
  select count(*) into n from public.tickets where id = t.id('tkW') and status = 'delivered' and revisions_used = 3;
  if n <> 1 then raise exception 'FAIL: a refused revision changed the ticket'; end if;
  raise notice 'PASS WF-s the revision allowance (included plus bought) is enforced and a refused revision changes nothing';

  -- ===================================================================================================================
  -- 6. Customer confirmation, deletion buffer and deletion tasks
  -- ===================================================================================================================
  v := t.call(null, null, null, format('select public.confirm_delivery(%L, %L)', pg_temp.cust('uA'), (select reference from public.tickets where id = t.id('tkX'))));
  if v <> 'confirm_delivery: not_delivered' then raise exception 'FAIL: confirming before delivery must be refused: %', v; end if;
  v := t.call(null, null, null, format('select public.confirm_delivery(%L, %L)', pg_temp.cust('uB'), (select reference from public.tickets where id = t.id('tkW'))));
  if v <> 'confirm_delivery: ticket_not_found' then raise exception 'FAIL: another customer confirmed: %', v; end if;
  v := t.call('authenticated', t.id('uA'), 'aal1', format('select public.confirm_delivery(%L, %L)', pg_temp.cust('uA'), (select reference from public.tickets where id = t.id('tkW'))));
  if v not like '%permission denied%' then raise exception 'FAIL: a customer called confirm_delivery directly: %', v; end if;

  update public.reminders set status = 'scheduled', scheduled_for = now() + interval '4 days' where ticket_id = t.id('tkW');
  update public.deletion_tasks set due_at = now() + interval '5 days', status = 'open', attested_at = null where ticket_id = t.id('tkW');
  v := t.val('service_role', null, null, format('public.confirm_delivery(%L, %L)', pg_temp.cust('uA'), (select reference from public.tickets where id = t.id('tkW'))));
  due := v::timestamptz;
  if due not between now() + interval '23 hours' and now() + interval '25 hours' then raise exception 'FAIL: confirmation should bring deletion to about 24 hours away, got %', due; end if;
  select count(*) into n from public.tickets where id = t.id('tkW') and status = 'completed' and current_stage = 'completed' and close_reason = 'customer_confirmed' and completed_at is not null and purge_due_at = due;
  if n <> 1 then raise exception 'FAIL: the ticket was not completed with the buffer'; end if;
  select count(*) into n from public.reminders where ticket_id = t.id('tkW') and kind in ('deletion_warning_1', 'deletion_warning_2') and status = 'skipped';
  select count(*) into n2 from public.reminders where ticket_id = t.id('tkW') and kind = 'post_deletion_notice' and scheduled_for = due;
  select count(*) into n3 from public.deletion_tasks where ticket_id = t.id('tkW') and due_at <= due;
  if n <> 2 or n2 <> 1 or n3 <> 1 then raise exception 'FAIL: reminders and the deletion task should follow the new date'; end if;
  v := t.val('service_role', null, null, format('public.confirm_delivery(%L, %L)', pg_temp.cust('uA'), (select reference from public.tickets where id = t.id('tkW'))));
  if v <> 'ERROR: confirm_delivery: not_delivered' then raise exception 'FAIL: a ticket was confirmed twice: %', v; end if;
  raise notice 'PASS WF-t confirming completes the ticket, brings deletion forward to the 24 hour buffer, and moves the reminders and task with it';

  -- confirmation can only bring deletion forward
  update public.tickets set status = 'delivered', current_stage = 'delivered', completed_at = null, close_reason = null, purge_due_at = now() + interval '2 hours' where id = t.id('tkW');
  v := t.val('service_role', null, null, format('public.confirm_delivery(%L, %L)', pg_temp.cust('uA'), (select reference from public.tickets where id = t.id('tkW'))));
  if v::timestamptz > now() + interval '2 hours 1 minute' then raise exception 'FAIL: confirming pushed deletion back: %', v; end if;
  raise notice 'PASS WF-u confirming never pushes deletion later than it was already due';

  -- deletion tasks
  update public.deletion_tasks set due_at = now() - interval '1 hour', status = 'open', attested_at = null where ticket_id = t.id('tkW');
  select id into task from public.deletion_tasks where ticket_id = t.id('tkW');
  v := t.val('authenticated', t.id('uOp1'), 'aal2', format('(select overdue from public.staff_deletion_tasks() where task_id = %L)', task));
  if v <> 'true' then raise exception 'FAIL: an overdue task should be flagged: %', v; end if;
  v := t.val('authenticated', t.id('uOp2'), 'aal2', format('(select count(*) from public.staff_deletion_tasks() where task_id = %L)', task));
  if v <> '0' then raise exception 'FAIL: another operator saw this task: %', v; end if;
  v := t.val('authenticated', t.id('uAdmin'), 'aal2', format('(select count(*) from public.staff_deletion_tasks() where task_id = %L)', task));
  if v <> '1' then raise exception 'FAIL: an admin should see every task: %', v; end if;
  v := t.call('authenticated', t.id('uOp2'), 'aal2', format('select public.attest_deletion(%L, null)', task));
  if v <> 'workflow: not_your_ticket' then raise exception 'FAIL: another operator attested: %', v; end if;
  v := t.call('authenticated', t.id('uOp1'), 'aal2', format('select public.attest_deletion(%L, %L)', task, repeat('x', 301)));
  if v <> 'workflow: invalid_notes' then raise exception 'FAIL: oversized notes accepted: %', v; end if;
  v := t.call('authenticated', t.id('uOp1'), 'aal2', format('select public.attest_deletion(%L, ''Folder, recycle bin and chat copies cleared'')', task));
  if v <> 'ok' then raise exception 'FAIL: attestation failed: %', v; end if;
  select count(*) into n from public.deletion_tasks where id = task and status = 'done' and attested_at is not null and notes like 'Folder%';
  select count(*) into n2 from public.audit_log where action = 'attest deletion' and entity_id = task and actor_id = t.id('sOp1');
  if n <> 1 or n2 <> 1 then raise exception 'FAIL: the attestation is not recorded and audited'; end if;
  v := t.call('authenticated', t.id('uOp1'), 'aal2', format('select public.attest_deletion(%L, null)', task));
  if v <> 'workflow: task_closed' then raise exception 'FAIL: a closed task was attested twice: %', v; end if;
  raise notice 'PASS WF-v deletion tasks are listed to their owner and admins with overdue flagged, and attested once, by the right person, with an audit row';
end $$;

-- ===========================================================================
-- Customers read their own documents and deliveries; others do not
-- ===========================================================================
do $$
declare n int; id_w uuid := t.id('tkW'); id_a uuid := t.id('tkA');
begin
  perform set_config('request.jwt.claims', t.claims(t.id('uB'), 'aal1'), true);
  set local role authenticated;
  select count(*) into n from public.documents where ticket_id in (id_w, id_a);
  reset role;
  perform set_config('request.jwt.claims', '', true);
  if n <> 0 then raise exception 'FAIL: a customer read another customer''s documents (%)', n; end if;
  raise notice 'PASS WF-w customers cannot read each other''s documents';
end $$;

rollback;
\echo ALL WORKFLOW AND DELIVERY TESTS PASSED
