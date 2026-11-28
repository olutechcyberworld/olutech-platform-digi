-- Real Supabase creates the account first and confirms the email afterwards. These tests reproduce that order.
\set ON_ERROR_STOP on
begin;

create function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as
  $$ begin if cond is not true then raise exception 'FAIL: %', msg; end if; raise notice 'PASS %', msg; end $$;

-- 1. A normal customer: created unconfirmed, confirmed a moment later.
insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
  values ('a0000000-0000-0000-0000-000000000001', 'Late@Cust.test', null, '{"provider":"google"}', '{"name":"Late User"}');
select pg_temp.ok((select c.email is null from public.customers c join public.customer_identities i on i.customer_id = c.id
                    where i.auth_user_id = 'a0000000-0000-0000-0000-000000000001'), '1a before confirmation no email is stored');
update auth.users set email_confirmed_at = now() where id = 'a0000000-0000-0000-0000-000000000001';
select pg_temp.ok((select c.email = 'Late@Cust.test' and c.email_verified_at is not null and c.full_name = 'Late User'
                     from public.customers c join public.customer_identities i on i.customer_id = c.id
                    where i.auth_user_id = 'a0000000-0000-0000-0000-000000000001'), '1b confirming the email fills the profile (the reported bug)');
select pg_temp.ok((select count(*) from public.customers where lower(email) = 'late@cust.test') = 1, '1c still exactly one profile');

-- 2. A staff address: the staff record exists first, the sign-in is created unconfirmed, then confirmed.
insert into public.staff_users (id, email, full_name, role) values ('b0000000-0000-0000-0000-000000000001', 'Late-Admin@Staff.test', 'Late Admin', 'admin');
insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
  values ('a0000000-0000-0000-0000-000000000002', 'late-admin@staff.test', null, '{"provider":"google"}', '{"name":"Late Admin"}');
select pg_temp.ok((select auth_user_id is null from public.staff_users where id = 'b0000000-0000-0000-0000-000000000001'), '2a an unverified sign-in is not linked to staff');
update auth.users set email_confirmed_at = now() where id = 'a0000000-0000-0000-0000-000000000002';
select pg_temp.ok((select auth_user_id = 'a0000000-0000-0000-0000-000000000002' from public.staff_users where id = 'b0000000-0000-0000-0000-000000000001'), '2b confirming the email links the staff record');
select pg_temp.ok(not exists (select 1 from public.customer_identities where auth_user_id = 'a0000000-0000-0000-0000-000000000002'), '2c the staff address keeps no customer profile');
select pg_temp.ok((select count(*) from public.audit_log where action = 'customer_profile_removed_for_staff' and entity_id = 'b0000000-0000-0000-0000-000000000001') = 1, '2d the removal is audited once');

-- 3. A staff record added AFTER the person already signed in as a customer.
insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data)
  values ('a0000000-0000-0000-0000-000000000003', 'later-staff@x.test', now(), '{"provider":"google"}');
select pg_temp.ok(exists (select 1 from public.customer_identities where auth_user_id = 'a0000000-0000-0000-0000-000000000003'), '3a they start as a customer');
insert into public.staff_users (email, role) values ('later-staff@x.test', 'operator');
select pg_temp.ok(not exists (select 1 from public.customer_identities where auth_user_id = 'a0000000-0000-0000-0000-000000000003'), '3b registering them as staff removes the empty customer profile');
select pg_temp.ok((select auth_user_id = 'a0000000-0000-0000-0000-000000000003' from public.staff_users where email = 'later-staff@x.test'), '3c and links their sign-in');

-- 4. A staff address whose customer profile already has a ticket keeps the profile.
insert into public.staff_users (email, role) values ('busy@staff.test', 'operator');
insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data)
  values ('a0000000-0000-0000-0000-000000000004', 'busy@staff.test', null, '{"provider":"google"}');
insert into public.tickets (ticket_type, customer_id)
  select 'enquiry', customer_id from public.customer_identities where auth_user_id = 'a0000000-0000-0000-0000-000000000004';
update auth.users set email_confirmed_at = now() where id = 'a0000000-0000-0000-0000-000000000004';
select pg_temp.ok(exists (select 1 from public.customer_identities where auth_user_id = 'a0000000-0000-0000-0000-000000000004'), '4a a profile that holds a ticket is never deleted');
select pg_temp.ok((select auth_user_id is not null from public.staff_users where email = 'busy@staff.test'), '4b the staff link is still made');
select pg_temp.ok((select c.email = 'busy@staff.test' from public.customers c join public.customer_identities i on i.customer_id = c.id where i.auth_user_id = 'a0000000-0000-0000-0000-000000000004'), '4c and the kept profile gets its email');

-- 5. An existing profile (for example opened from WhatsApp) with the same address: the sign-in attaches to it.
insert into public.customers (id, email, claimed) values ('c0000000-0000-0000-0000-000000000001', 'whatsapp@cust.test', false);
select count(*) as before_count from public.customers \gset
insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
  values ('a0000000-0000-0000-0000-000000000005', 'WhatsApp@Cust.test', null, '{"provider":"google"}', '{"name":"Wa User"}');
update auth.users set email_confirmed_at = now() where id = 'a0000000-0000-0000-0000-000000000005';
select pg_temp.ok((select customer_id = 'c0000000-0000-0000-0000-000000000001' from public.customer_identities where auth_user_id = 'a0000000-0000-0000-0000-000000000005'), '5a the sign-in attaches to the existing profile');
select pg_temp.ok((select claimed and email_verified_at is not null and full_name = 'Wa User' from public.customers where id = 'c0000000-0000-0000-0000-000000000001'), '5b which becomes claimed and verified');
select pg_temp.ok((select count(*) from public.customers) = :before_count, '5c and no stray blank profile is left behind');

-- 6. An email that is never confirmed is never stored.
insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data)
  values ('a0000000-0000-0000-0000-000000000006', 'never@cust.test', null, '{"provider":"email"}');
select pg_temp.ok((select c.email is null from public.customers c join public.customer_identities i on i.customer_id = c.id where i.auth_user_id = 'a0000000-0000-0000-0000-000000000006'), '6 an unverified email is never stored');

-- 7. Repair of rows created under the old behaviour, and idempotence.
alter table auth.users disable trigger on_auth_user_confirmed;
insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
  values ('a0000000-0000-0000-0000-000000000007', 'oldbug@cust.test', null, '{"provider":"google"}', '{"name":"Old Bug"}');
update auth.users set email_confirmed_at = now() where id = 'a0000000-0000-0000-0000-000000000007';
alter table auth.users enable trigger on_auth_user_confirmed;
select pg_temp.ok((select c.email is null from public.customers c join public.customer_identities i on i.customer_id = c.id where i.auth_user_id = 'a0000000-0000-0000-0000-000000000007'), '7a reproduced the old broken state');
do $$ declare r record; begin for r in select id from auth.users where email_confirmed_at is not null loop perform public.reconcile_auth_user(r.id); end loop; end $$;
select pg_temp.ok((select c.email = 'oldbug@cust.test' from public.customers c join public.customer_identities i on i.customer_id = c.id where i.auth_user_id = 'a0000000-0000-0000-0000-000000000007'), '7b the repair routine fixes it');
select count(*) as c1 from public.customers \gset
select count(*) as s1 from public.staff_users where auth_user_id is not null \gset
do $$ declare r record; begin for r in select id from auth.users loop perform public.reconcile_auth_user(r.id); end loop; end $$;
select pg_temp.ok((select count(*) from public.customers) = :c1 and (select count(*) from public.staff_users where auth_user_id is not null) = :s1, '7c running the repair again changes nothing');
select pg_temp.ok(not has_function_privilege('authenticated', 'public.reconcile_auth_user(uuid)', 'execute')
                  and not has_function_privilege('anon', 'public.reconcile_auth_user(uuid)', 'execute'), '7d customers and visitors cannot call the routine');

rollback;
\echo 'ALL LATE-CONFIRMATION TESTS PASSED'
