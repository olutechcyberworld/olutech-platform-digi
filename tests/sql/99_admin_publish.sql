-- Publishing and prices by one admin (patch 0024). One transaction, rolled back at the end.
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

insert into public.staff_users (id, email, full_name, role) values
  (t.id('pAdmin'), 'padmin@staff.test', 'Publish Admin', 'admin'), (t.id('pOp'), 'pop@staff.test', 'Publish Operator', 'operator');
insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data) values
  (t.id('uPA'), 'padmin@staff.test', now(), '{"provider":"google"}'), (t.id('uPO'), 'pop@staff.test', now(), '{"provider":"google"}');
insert into public.staff_sessions (session_id, staff_id) select s.auth_user_id, s.id from public.staff_users s where s.id in (t.id('pAdmin'), t.id('pOp'));
insert into public.server_secrets (name, value) values ('staff_proof_key', 'test-staff-proof-key-0123456789abcdef') on conflict (name) do update set value = excluded.value;

select t.ok(t.staff(t.id('uPO'), format('public.admin_publish_service(%L)', v.id)) like '%not_admin%', 'an operator cannot publish')
  from public.service_versions v join public.services s on s.id = v.service_id where s.slug = 'nerd-enrolment';
select t.ok(coalesce(t.staff(t.id('uPA'), format('public.admin_publish_service(%L)', v.id)), '') not like 'ERROR%', 'one admin publishes')
  from public.service_versions v join public.services s on s.id = v.service_id where s.slug = 'nerd-enrolment';
select t.ok(s.status = 'active' and v.status = 'published', 'the service is live')
  from public.services s join public.service_versions v on v.id = s.current_version_id where s.slug = 'nerd-enrolment';
select t.ok(coalesce(t.staff(t.id('uPA'), format('public.admin_set_price(%L, %L, 260000)', s.id, 'service')), '') not like 'ERROR%', 'an admin changes a price')
  from public.services s where s.slug = 'nerd-enrolment';
select t.ok((select list_price_minor from public.current_prices_all p join public.services s on s.id = p.service_id
             where s.slug = 'nerd-enrolment' and p.price_key = 'service') = 260000, 'the new price is current');
select t.ok(t.staff(t.id('uPO'), format('public.admin_new_version(%L)', s.current_version_id)) like '%not_admin%', 'an operator cannot start a version')
  from public.services s where s.slug = 'nerd-enrolment';
select t.ok(coalesce(t.staff(t.id('uPA'), format('public.admin_new_version(%L)', s.current_version_id)), '') not like 'ERROR%', 'a new version starts')
  from public.services s where s.slug = 'nerd-enrolment';
select t.ok(count(*) = 2 and count(*) filter (where v.status = 'draft') = 1, 'the published version stays beside the draft')
  from public.service_versions v join public.services s on s.id = v.service_id where s.slug = 'nerd-enrolment';
select t.ok(coalesce(t.staff(t.id('uPA'), format('public.admin_copy_service(%L, %L, %L)', s.current_version_id, 'copy-test', 'Copy test')), '') not like 'ERROR%', 'a service is copied')
  from public.services s where s.slug = 'nerd-enrolment';
select t.ok((select count(*) from public.current_prices_all p join public.services s on s.id = p.service_id where s.slug = 'copy-test') = 4, 'with its prices');
select t.ok(coalesce(t.staff(t.id('uPA'), format('public.admin_save_charges(%L, %L::jsonb, %L::jsonb, %L::jsonb, %L::jsonb, %L::jsonb)',
    v.id, v.form_schema, v.pricing_rules, v.workflow, '{}', '{"express": 100000}')), '') not like 'ERROR%', 'an admin saves charges')
  from public.service_versions v join public.services s on s.id = v.service_id where s.slug = 'copy-test';
select t.ok(count(*) = 1, 'the express fee is stored') from public.prices p join public.services s on s.id = p.service_id where s.slug = 'copy-test' and p.price_key = 'express';
select t.ok(t.staff(t.id('uPO'), 'public.admin_create_service(''x-new'',''cvs-and-letters'',''{}'',''{}'',''{}'',''{}'',''s'',''n'',100)') like '%not_admin%', 'an operator cannot create a service');
select t.ok(coalesce(t.staff(t.id('uPA'), 'public.admin_create_service(''x-new'',''cvs-and-letters'',''{}'',''{}'',''{}'',''{}'',''s'',''n'',100)'), '') not like 'ERROR%', 'an admin creates a service');
select t.ok(coalesce(t.staff(t.id('uPA'), format('public.admin_set_service_status(%L, ''unavailable'')', id)), '') not like 'ERROR%', 'a live service is made unavailable')
  from public.services where slug = 'nerd-enrolment';
select t.ok(not exists (select 1 from public.available_services where slug = 'nerd-enrolment'), 'customers no longer see it');
select t.ok(coalesce(t.staff(t.id('uPA'), format('public.admin_set_service_status(%L, ''remove'')', id)), '') not like 'ERROR%', 'a service is removed')
  from public.services where slug = 'x-new';
select t.ok(coalesce(t.staff(t.id('uPA'), format('public.admin_save_draft(%L, %L::jsonb, %L::jsonb, %L::jsonb, ''scope'', ''notice'')', v.id, v.form_schema, '{}', '{"field.phone": "help"}')), '') not like 'ERROR%', 'an admin saves a draft with help text')
  from public.service_versions v join public.services s on s.id = v.service_id where s.slug = 'copy-test';
select t.ok(tr.instructions ->> 'field.phone' = 'help', 'the help text is stored')
  from public.service_translations tr join public.service_versions v on v.id = tr.service_version_id join public.services s on s.id = v.service_id where s.slug = 'copy-test';
-- Every column the admin screens read must exist (patch 0030): a wrong name only fails on the live page.
select t.ok(count(*) >= 0, 'the services list query matches the schema') from (
  select s.id, s.slug, s.status, c.labels, v.id, v.version_number, v.status, v.grace_days, v.pricing_rules, v.workflow, v.form_schema,
         tr.language, tr.labels, tr.scope_statement, tr.instructions, tr.messages, p.price_key, p.list_price_minor, p.effective_from, p.created_at
    from public.services s
    join public.service_categories c on c.id = s.category_id
    join public.service_versions v on v.service_id = s.id
    join public.service_translations tr on tr.service_version_id = v.id
    join public.prices p on p.service_id = s.id) q;
select t.ok(t.staff(t.id('uPO'), 'public.admin_save_category(null, ''Printing'')') like '%not_admin%', 'an operator cannot add a category');
select t.ok(coalesce(t.staff(t.id('uPA'), 'public.admin_save_category(null, ''Identity and tax'')'), '') not like 'ERROR%', 'an admin adds a category');
select t.ok((select slug from public.service_categories where labels ->> 'en' = 'Identity and tax') = 'identity-and-tax', 'with its short name');
select t.ok(t.staff(t.id('uPA'), format('public.admin_delete_category(%L)', category_id)) like '%in_use%', 'a category in use is kept')
  from public.services where slug = 'nerd-enrolment';
rollback;
