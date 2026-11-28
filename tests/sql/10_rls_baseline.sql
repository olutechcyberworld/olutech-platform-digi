-- Baseline access-control tests for the foundation migration. Fails loudly on the first broken rule.
\set ON_ERROR_STOP on
begin;

insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', 'a@example.com', now(), '{"provider":"google"}', '{"name":"Ada"}'),
  ('22222222-2222-2222-2222-222222222222', 'b@example.com', now(), '{"provider":"email"}',  '{}');

-- 1. First sign-in created profiles and identities with the right provider.
do $$
declare n int; p text; nm text; ev timestamptz; lang text; cl boolean; t boolean;
begin
  select count(*) into n from public.customers;
  if n <> 2 then raise exception 'FAIL 1a: expected 2 customers, got %', n; end if;
  select count(*) into n from public.customer_identities;
  if n <> 2 then raise exception 'FAIL 1b: expected 2 identities, got %', n; end if;
  select ci.provider into p from public.customer_identities ci where ci.auth_user_id = '11111111-1111-1111-1111-111111111111';
  if p <> 'google' then raise exception 'FAIL 1c: provider was %', p; end if;
  select ci.provider into p from public.customer_identities ci where ci.auth_user_id = '22222222-2222-2222-2222-222222222222';
  if p <> 'email' then raise exception 'FAIL 1d: provider was %', p; end if;
  select full_name, email_verified_at, preferred_language, claimed, is_test
    into nm, ev, lang, cl, t from public.customers where email = 'a@example.com';
  if nm <> 'Ada' or ev is null or lang <> 'en' or not cl or t then raise exception 'FAIL 1e: profile defaults wrong'; end if;
  raise notice 'PASS 1: profiles and identities created on first sign-in';
end $$;

-- 2. A signed-in customer sees only their own rows.
do $$
declare n int; e text;
begin
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);
  select count(*), min(email) into n, e from public.customers;
  if n <> 1 or e <> 'a@example.com' then raise exception 'FAIL 2a: A saw % rows (%)', n, e; end if;
  select count(*) into n from public.customer_identities;
  if n <> 1 then raise exception 'FAIL 2b: A saw % identities', n; end if;
  perform set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', true);
  select count(*), min(email) into n, e from public.customers;
  if n <> 1 or e <> 'b@example.com' then raise exception 'FAIL 2c: B saw % rows (%)', n, e; end if;
  reset role;
  raise notice 'PASS 2: customers see only their own rows';
end $$;

-- 3. Own profile is editable; someone else's is not.
do $$
declare b_id uuid; rc int;
begin
  select id into b_id from public.customers where email = 'b@example.com';
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);
  update public.customers set full_name = 'Ada Obi' where email = 'a@example.com';
  get diagnostics rc = row_count;
  if rc <> 1 then raise exception 'FAIL 3a: own update changed % rows', rc; end if;
  update public.customers set full_name = 'Hacked' where id = b_id;
  get diagnostics rc = row_count;
  if rc <> 0 then raise exception 'FAIL 3b: cross-customer update changed % rows', rc; end if;
  reset role;
  raise notice 'PASS 3: own update works, cross-customer update changes nothing';
end $$;

-- 4. Protected columns, inserts, deletes and invalid values are refused.
do $$
declare denied boolean;
begin
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);

  denied := false;
  begin update public.customers set is_test = true where email = 'a@example.com';
  exception when insufficient_privilege then denied := true; end;
  if not denied then raise exception 'FAIL 4a: customer could edit is_test'; end if;

  denied := false;
  begin update public.customers set email_verified_at = null where email = 'a@example.com';
  exception when insufficient_privilege then denied := true; end;
  if not denied then raise exception 'FAIL 4b: customer could edit email_verified_at'; end if;

  denied := false;
  begin update public.customers set claimed = false where email = 'a@example.com';
  exception when insufficient_privilege then denied := true; end;
  if not denied then raise exception 'FAIL 4c: customer could edit claimed'; end if;

  denied := false;
  begin insert into public.customers (email) values ('new@example.com');
  exception when insufficient_privilege then denied := true; end;
  if not denied then raise exception 'FAIL 4d: customer could insert a customer'; end if;

  denied := false;
  begin delete from public.customers where email = 'a@example.com';
  exception when insufficient_privilege then denied := true; end;
  if not denied then raise exception 'FAIL 4e: customer could delete a customer'; end if;

  denied := false;
  begin insert into public.customer_identities (customer_id, provider, provider_subject)
        select id, 'phone', '+2340000000000' from public.customers where email = 'a@example.com';
  exception when insufficient_privilege then denied := true; end;
  if not denied then raise exception 'FAIL 4f: customer could insert an identity'; end if;

  denied := false;
  begin update public.customers set preferred_language = 'fr' where email = 'a@example.com';
  exception when check_violation then denied := true; end;
  if not denied then raise exception 'FAIL 4g: invalid language accepted'; end if;

  reset role;
  raise notice 'PASS 4: protected columns, inserts, deletes and invalid values are refused';
end $$;

-- 5. Anonymous visitors see no customer data but can call the health check.
do $$
declare denied boolean; ts timestamptz;
begin
  set local role anon;
  denied := false;
  begin perform 1 from public.customers limit 1;
  exception when insufficient_privilege then denied := true; end;
  if not denied then raise exception 'FAIL 5a: anon could read customers'; end if;
  denied := false;
  begin perform 1 from public.customer_identities limit 1;
  exception when insufficient_privilege then denied := true; end;
  if not denied then raise exception 'FAIL 5b: anon could read identities'; end if;
  select public.health_ping() into ts;
  if ts is null then raise exception 'FAIL 5c: health_ping returned null'; end if;
  reset role;
  raise notice 'PASS 5: anon is locked out of customer data; health check works';
end $$;

-- 6. Internal functions are not callable by customers or visitors.
do $$
begin
  if has_function_privilege('authenticated', 'public.handle_new_auth_user()', 'execute')
     or has_function_privilege('anon', 'public.handle_new_auth_user()', 'execute') then
    raise exception 'FAIL 6a: handle_new_auth_user is executable by app roles';
  end if;
  if has_function_privilege('anon', 'public.current_customer_id()', 'execute') then
    raise exception 'FAIL 6b: current_customer_id is executable by anon';
  end if;
  raise notice 'PASS 6: internal functions are not exposed';
end $$;

-- 7. Changing the phone number clears its verified time.
do $$
declare pv timestamptz;
begin
  update public.customers set phone = '+2340000000001', phone_verified_at = now() where email = 'a@example.com';
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);
  update public.customers set phone = '+2340000000002' where email = 'a@example.com';
  select phone_verified_at into pv from public.customers where email = 'a@example.com';
  reset role;
  if pv is not null then raise exception 'FAIL 7: phone_verified_at survived a phone change'; end if;
  raise notice 'PASS 7: phone change clears verification';
end $$;

-- 8. A verified email matching an existing profile attaches to it; an unverified email is not stored.
do $$
declare n int; cl boolean; e text;
begin
  insert into public.customers (email, claimed) values ('c@example.com', false);
  insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data)
    values ('33333333-3333-3333-3333-333333333333', 'C@Example.com', now(), '{"provider":"google"}');
  select count(*) into n from public.customers where lower(email) = 'c@example.com';
  if n <> 1 then raise exception 'FAIL 8a: expected 1 customer for c@, got %', n; end if;
  select claimed into cl from public.customers where lower(email) = 'c@example.com';
  if not cl then raise exception 'FAIL 8b: profile was not marked claimed'; end if;

  insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data)
    values ('44444444-4444-4444-4444-444444444444', 'd@example.com', null, '{"provider":"email"}');
  select c.email into e from public.customers c
    join public.customer_identities ci on ci.customer_id = c.id
   where ci.auth_user_id = '44444444-4444-4444-4444-444444444444';
  if e is not null then raise exception 'FAIL 8c: unverified email was stored (%)', e; end if;
  raise notice 'PASS 8: email attach and unverified email handling';
end $$;

rollback;
\echo 'ALL BASELINE ACCESS TESTS PASSED'
