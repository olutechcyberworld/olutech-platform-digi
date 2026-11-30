-- Fix: Supabase creates the sign-in account first and marks the email verified a moment later (an UPDATE).
-- The earlier triggers decided everything at INSERT time, so real sign-ups got a customer profile with no email,
-- and a staff address was not recognised. This migration makes one idempotent routine, reconcile_auth_user(), that
-- runs whenever an account is created, its email is confirmed, or a staff record is linked, and then repairs
-- the rows that already exist.

create function public.reconcile_auth_user(p_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  u              record;
  v_staff_id     uuid;
  v_customer_id  uuid;
  v_existing_id  uuid;
  v_removed      boolean := false;
begin
  select id, email, email_confirmed_at into u from auth.users where id = p_user_id;
  if not found or u.email is null or u.email_confirmed_at is null then return; end if;  -- never trust an unverified email

  select ci.customer_id into v_customer_id
    from public.customer_identities ci where ci.auth_user_id = p_user_id limit 1;

  -- 1. Staff: link the sign-in to the staff record. A staff address does not keep an empty customer profile.
  select s.id into v_staff_id from public.staff_users s where s.email = lower(u.email) and s.active limit 1;
  if v_staff_id is not null then
    update public.staff_users set auth_user_id = p_user_id where id = v_staff_id and auth_user_id is null;
    if v_customer_id is not null
       and not exists (select 1 from public.tickets t where t.customer_id = v_customer_id)
       and not exists (select 1 from public.consents c where c.customer_id = v_customer_id)
       and not exists (select 1 from public.profile_merges m where m.kept_customer_id = v_customer_id)
       and (select count(*) from public.customer_identities x where x.customer_id = v_customer_id) = 1 then
      delete from public.customers where id = v_customer_id;   -- its identity row goes with it
      if found then
        v_removed := true;
        perform public.audit('system', null, 'customer_profile_removed_for_staff', 'staff_users', v_staff_id, '{}'::jsonb);
      end if;
    end if;
    if v_removed or v_customer_id is null then return; end if;
  end if;

  -- 2. Customer: record the verified email, or attach this sign-in to a profile that already owns the address.
  if v_customer_id is null then return; end if;
  select c.id into v_existing_id from public.customers c
   where lower(c.email) = lower(u.email) and c.id <> v_customer_id limit 1;

  if v_existing_id is not null then
    update public.customer_identities set customer_id = v_existing_id where auth_user_id = p_user_id;
    update public.customers
       set claimed = true,
           email_verified_at = coalesce(email_verified_at, u.email_confirmed_at),
           full_name = coalesce(full_name, (select n.full_name from public.customers n where n.id = v_customer_id))
     where id = v_existing_id;
    delete from public.customers d
     where d.id = v_customer_id
       and not exists (select 1 from public.customer_identities x where x.customer_id = d.id)
       and not exists (select 1 from public.tickets t where t.customer_id = d.id)
       and not exists (select 1 from public.consents c where c.customer_id = d.id)
       and not exists (select 1 from public.profile_merges m where m.kept_customer_id = d.id);
  else
    update public.customers
       set email = coalesce(email, u.email),
           email_verified_at = coalesce(email_verified_at, u.email_confirmed_at)
     where id = v_customer_id and (email is null or lower(email) = lower(u.email));
  end if;
end $$;
revoke all on function public.reconcile_auth_user(uuid) from public, anon, authenticated;
grant execute on function public.reconcile_auth_user(uuid) to service_role;

-- First sign-in: always create a blank profile and identity, then reconcile if the email is already verified.
create or replace function public.handle_new_auth_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_customer_id uuid;
  v_provider    text;
  v_name        text;
begin
  v_provider := case coalesce(new.raw_app_meta_data ->> 'provider', 'email')
                  when 'google' then 'google' when 'phone' then 'phone' else 'email' end;
  v_name := nullif(coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'), '');

  insert into public.customers (full_name) values (v_name) returning id into v_customer_id;
  insert into public.customer_identities (customer_id, provider, provider_subject, auth_user_id)
  values (v_customer_id, v_provider, new.id::text, new.id);

  if new.email_confirmed_at is not null then
    perform public.reconcile_auth_user(new.id);
  end if;
  return new;
end $$;

-- The real order of events: the email is confirmed after the account row exists.
create function public.handle_auth_user_confirmed()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.reconcile_auth_user(new.id);
  return new;
end $$;
revoke all on function public.handle_auth_user_confirmed() from public, anon, authenticated;
create trigger on_auth_user_confirmed
  after update of email, email_confirmed_at on auth.users
  for each row
  when (new.email_confirmed_at is not null
        and (old.email_confirmed_at is null or old.email is distinct from new.email))
  execute function public.handle_auth_user_confirmed();

-- Registering or reactivating a staff member whose sign-in already exists: link it and drop any empty customer profile.
create function public.staff_users_after_link()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.reconcile_auth_user(new.auth_user_id);
  return new;
end $$;
revoke all on function public.staff_users_after_link() from public, anon, authenticated;
create trigger staff_users_after_link
  after insert or update of auth_user_id, email, active on public.staff_users
  for each row when (new.auth_user_id is not null and new.active)
  execute function public.staff_users_after_link();

-- Repair rows created before this fix: fill missing emails, link staff, remove empty customer profiles of staff.
do $$
declare r record;
begin
  for r in select id from auth.users where email_confirmed_at is not null loop
    perform public.reconcile_auth_user(r.id);
  end loop;
end $$;
