-- create_service_request tests. One transaction, rolled back at the end.
\set ON_ERROR_STOP on
begin;

insert into public.customers (email, email_verified_at, full_name) values ('req@example.test', now(), 'Req Test');
insert into public.customers (email, full_name) values ('unverified@example.test', 'Unverified Test');

-- Calls the function with sensible defaults and returns 'ok' or the error text. Overrides come in as JSON.
create function pg_temp.attempt(p_over jsonb default '{}') returns text language plpgsql as $$
declare
  v_ticket uuid := coalesce((p_over ->> 'ticket_id')::uuid, gen_random_uuid());
begin
  perform * from public.create_service_request(
    v_ticket,
    coalesce((p_over ->> 'customer_id')::uuid, (select id from public.customers where email = 'req@example.test')),
    coalesce((p_over ->> 'version_id')::uuid, (select v.id from public.service_versions v join public.services s on s.id = v.service_id where s.slug = 'cv-writing' and v.version_number = 1)),
    coalesce(p_over ->> 'language', 'en'),
    coalesce((p_over ->> 'is_test')::boolean, true),
    coalesce(p_over ->> 'token', 'token-' || v_ticket::text),
    'CV writing',
    coalesce(p_over ->> 'currency', 'NGN'),
    coalesce(p_over -> 'plain', '{"full_name": "Test Person", "cv_format": "private_sector"}'::jsonb),
    coalesce(p_over -> 'sensitive', jsonb_build_object('referees', jsonb_build_object('hex', repeat('ab', 29), 'key_id', 'k1'))),
    coalesce(p_over -> 'lines', '[{"line_type": "base", "description": "CV writing", "price_key": "base", "quantity": 1, "unit_amount_minor": 500000, "list_unit_amount_minor": 500000, "amount_minor": 500000},
                                  {"line_type": "per_unit", "description": "Extra revisions", "price_key": "extra_revision", "quantity": 2, "unit_amount_minor": 150000, "list_unit_amount_minor": 150000, "amount_minor": 300000}]'::jsonb),
    coalesce(p_over -> 'acks', '[{"kind": "deletion_terms", "text_version": "cv-writing/v1/en/deletion_terms", "language": "en"},
                                 {"kind": "scope_statement", "text_version": "cv-writing/v1/en/scope_statement", "language": "en"}]'::jsonb));
  return 'ok';
exception when others then return sqlerrm;
end $$;

do $$
declare
  t1 constant uuid := '00000000-0000-4000-8000-000000000001';
  r record; n int; s bigint; msg text; case_ record; before_n int; tickets_before int; v_service uuid; v_version uuid; sa uuid; sb uuid;
begin
  -- Happy path -------------------------------------------------------------------------------------------------
  if pg_temp.attempt(jsonb_build_object('ticket_id', t1)) <> 'ok' then
    raise exception 'FAIL: the happy path did not succeed: %', pg_temp.attempt(jsonb_build_object('ticket_id', gen_random_uuid()));
  end if;
  select * into r from public.tickets where id = t1;
  if r.status <> 'awaiting_payment' or r.ticket_type <> 'service_request' or not r.is_test or r.reference !~ '^DH-' or r.channel <> 'website' then
    raise exception 'FAIL: the ticket was not created as expected: %', row_to_json(r);
  end if;
  raise notice 'PASS REQ-a a ticket is created awaiting payment with a short reference';

  select count(*) into n from public.ticket_answers where ticket_id = t1 and not is_sensitive and value is not null and ciphertext is null;
  if n <> 2 then raise exception 'FAIL: expected 2 plain answers, found %', n; end if;
  select count(*) into n from public.ticket_answers where ticket_id = t1 and is_sensitive and value is null and key_id = 'k1' and length(ciphertext) = 29;
  if n <> 1 then raise exception 'FAIL: the sensitive answer was not stored as ciphertext with its key id'; end if;
  raise notice 'PASS REQ-b plain answers are stored as data and sensitive answers only as ciphertext';

  select count(*), sum(amount_minor) into n, s from public.price_lines where ticket_id = t1;
  if n <> 2 or s <> 800000 then raise exception 'FAIL: price lines were not frozen correctly'; end if;
  select count(*) into n from public.acknowledgements where ticket_id = t1 and language = 'en';
  if n <> 2 then raise exception 'FAIL: both acknowledgements must be recorded'; end if;
  select * into r from public.payments where ticket_id = t1;
  if r.status <> 'pending' or r.amount_expected_minor <> 800000 or r.currency <> 'NGN' or r.reference !~ '^PAY-'
     or r.expires_at < now() + interval '71 hours' or r.expires_at > now() + interval '73 hours' then
    raise exception 'FAIL: the expected payment is wrong: %', row_to_json(r);
  end if;
  select count(*) into n from public.ticket_events where ticket_id = t1 and event_type = 'request_submitted' and visible_to_customer;
  if n <> 1 then raise exception 'FAIL: the submission event is missing'; end if;
  raise notice 'PASS REQ-c prices, acknowledgements, the expected payment (72 hours) and the event are written together';

  -- A repeated submission returns the first ticket ---------------------------------------------------------------
  select count(*) into before_n from public.tickets;
  select * into r from public.create_service_request(gen_random_uuid(),
    (select id from public.customers where email = 'req@example.test'),
    (select service_version_id from public.tickets where id = t1), 'en', true, 'token-' || t1::text, 'CV writing', 'NGN',
    '{"full_name": "Test Person"}'::jsonb, '{}'::jsonb,
    '[{"line_type": "base", "description": "x", "quantity": 1, "unit_amount_minor": 1, "amount_minor": 1}]'::jsonb,
    '[{"kind": "deletion_terms", "text_version": "v", "language": "en"}, {"kind": "scope_statement", "text_version": "v", "language": "en"}]'::jsonb);
  if r.out_created or r.out_ticket_id <> t1 or r.out_amount_minor <> 800000 or (select count(*) from public.tickets) <> before_n then
    raise exception 'FAIL: a repeated submission created another ticket or changed the amount';
  end if;
  raise notice 'PASS REQ-d sending the same submission again returns the first ticket';

  -- Rejections: each carries a clear code and leaves nothing behind ----------------------------------------------
  select count(*) into tickets_before from public.tickets;
  for case_ in select * from (values
    ('invalid_language',               '{"language": "fr"}'::jsonb),
    ('invalid_submission_token',       '{"token": "short"}'),
    ('invalid_currency',               '{"currency": "naira"}'),
    ('customer_email_not_verified',    jsonb_build_object('customer_id', (select id from public.customers where email = 'unverified@example.test'))),
    ('customer_not_found',             jsonb_build_object('customer_id', gen_random_uuid())),
    ('version_not_found',              jsonb_build_object('version_id', gen_random_uuid())),
    ('service_not_available',          '{"is_test": false}'),
    ('price_line_mismatch',            '{"lines": [{"line_type": "base", "description": "x", "quantity": 2, "unit_amount_minor": 100, "amount_minor": 150}]}'),
    ('invalid_price_lines',            '{"lines": []}'),
    ('invalid_price_lines',            '{"lines": [{"line_type": "discount", "description": "x", "quantity": 1, "unit_amount_minor": 100, "amount_minor": 100}]}'),
    ('invalid_price_lines',            '{"lines": [{"line_type": "base", "description": "x", "quantity": 1, "unit_amount_minor": -5, "amount_minor": -5}]}'),
    ('nothing_to_pay',                 '{"lines": [{"line_type": "base", "description": "x", "quantity": 1, "unit_amount_minor": 0, "amount_minor": 0}]}'),
    ('acknowledgement_required',       '{"acks": [{"kind": "scope_statement", "text_version": "v", "language": "en"}]}'),
    ('invalid_acknowledgements',       '{"acks": [{"kind": "scope_statement", "text_version": "v", "language": "en"}, {"kind": "scope_statement", "text_version": "v", "language": "en"}]}'),
    ('invalid_sensitive_answers',      '{"sensitive": {"referees": {"hex": "zz", "key_id": "k1"}}}'),
    ('invalid_sensitive_answers',      '{"sensitive": {"referees": {"hex": "abab", "key_id": "k1"}}}'),
    ('answer_key_clash',               '{"plain": {"referees": "x"}}'),
    ('invalid_answers',                '{"plain": {"Bad Key": "x"}}'),
    ('invalid_answers',                '{"plain": {"note": null}}')
  ) as c(code, over) loop
    msg := pg_temp.attempt(case_.over);
    if msg <> 'create_service_request: ' || case_.code then
      raise exception 'FAIL: expected % for %, got %', case_.code, case_.over, msg;
    end if;
  end loop;
  if (select count(*) from public.tickets) <> tickets_before then
    raise exception 'FAIL: a rejected request left a ticket behind';
  end if;
  raise notice 'PASS REQ-e nineteen bad requests are each rejected with a specific code and create nothing';

  -- A failure part-way through rolls everything back ---------------------------------------------------------------
  update public.app_settings set value = '"abc"'::jsonb where key = 'unpaid_expiry_hours';
  msg := pg_temp.attempt('{"token": "token-midway-failure"}');
  update public.app_settings set value = '72'::jsonb where key = 'unpaid_expiry_hours';
  if msg = 'ok' then raise exception 'FAIL: the corrupted setting should have stopped the request'; end if;
  if exists (select 1 from public.tickets where submission_token = 'token-midway-failure') then raise exception 'FAIL: a failed request left a ticket behind'; end if;
  raise notice 'PASS REQ-f a failure after the ticket was written rolls the whole request back';

  -- Real requests need a live service and an active payment method ------------------------------------------------
  select id into v_service from public.services where slug = 'cv-writing';
  select id into v_version from public.service_versions where service_id = v_service and version_number = 1;
  insert into public.staff_users (email, role) values ('a@example.test', 'admin') returning id into sa;
  insert into public.staff_users (email, role) values ('b@example.test', 'admin') returning id into sb;
  update public.service_versions set status = 'approved', approved_by = sa where id = v_version;
  update public.service_versions set status = 'published', published_by = sb where id = v_version;
  update public.services set status = 'active' where id = v_service;
  msg := pg_temp.attempt('{"is_test": false}');
  if msg <> 'create_service_request: payment_method_inactive' then raise exception 'FAIL: a real request must wait for the business account, got %', msg; end if;
  update public.payment_methods set active = true where code = 'bank_transfer';
  if pg_temp.attempt('{"is_test": false}') <> 'ok' then raise exception 'FAIL: a real request on a live service with an active payment method should succeed'; end if;
  update public.services set status = 'paused' where id = v_service;
  msg := pg_temp.attempt('{"is_test": false}');
  if msg <> 'create_service_request: service_not_available' then raise exception 'FAIL: a paused service must not take real requests, got %', msg; end if;
  raise notice 'PASS REQ-g real requests need a live service and an active payment method';

  -- Only the server layer may call it --------------------------------------------------------------------------------
  if has_function_privilege('anon', 'public.create_service_request(uuid,uuid,uuid,text,boolean,text,text,text,jsonb,jsonb,jsonb,jsonb)', 'execute')
     or has_function_privilege('authenticated', 'public.create_service_request(uuid,uuid,uuid,text,boolean,text,text,text,jsonb,jsonb,jsonb,jsonb)', 'execute') then
    raise exception 'FAIL: a browser-facing role can create requests directly';
  end if;
  if not has_function_privilege('service_role', 'public.create_service_request(uuid,uuid,uuid,text,boolean,text,text,text,jsonb,jsonb,jsonb,jsonb)', 'execute') then
    raise exception 'FAIL: the server layer cannot create requests';
  end if;
  raise notice 'PASS REQ-h only the server layer can call the function';
end $$;

rollback;
do $$ begin raise notice 'ALL CREATE-REQUEST TESTS PASSED'; end $$;
