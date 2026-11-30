-- Phase 1 foundation: customer profile, sign-in identities, baseline row-level security.
-- Spec references: Section 5 (identity), Section 9 (people and access), Section 12 (security rules).
-- All schema changes live in versioned migration files. Never change the schema by hand in the dashboard.

-- ---------------------------------------------------------------------------
-- customers: one row per person. Internal id is a random uuid; customers see only short references later.
-- ---------------------------------------------------------------------------
create table public.customers (
  id                 uuid primary key default gen_random_uuid(),
  email              text,
  email_verified_at  timestamptz,
  phone              text,
  phone_verified_at  timestamptz,
  full_name          text,
  preferred_language text not null default 'en'
                     check (preferred_language in ('en', 'yo', 'ha', 'pcm')),
  claimed            boolean not null default true,
  is_test            boolean not null default false,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create unique index customers_email_unique on public.customers (lower(email)) where email is not null;
create index customers_phone_idx on public.customers (phone) where phone is not null;
create index customers_is_test_idx on public.customers (is_test) where is_test;

comment on column public.customers.is_test is
  'True for accounts created during testing. Used by supabase/ops/purge_test_data.sql before launch.';
comment on column public.customers.phone_verified_at is
  'Null until a verification method exists (Section 16, phone one-time codes are still open).';

-- ---------------------------------------------------------------------------
-- customer_identities: one row per sign-in method or phone key (Section 9).
-- ---------------------------------------------------------------------------
create table public.customer_identities (
  id               uuid primary key default gen_random_uuid(),
  customer_id      uuid not null references public.customers (id) on delete cascade,
  provider         text not null check (provider in ('google', 'email', 'phone', 'whatsapp')),
  provider_subject text not null,
  auth_user_id     uuid references auth.users (id) on delete cascade,
  created_at       timestamptz not null default now(),
  unique (provider, provider_subject)
);

create index customer_identities_customer_idx on public.customer_identities (customer_id);
create index customer_identities_auth_user_idx on public.customer_identities (auth_user_id);

-- ---------------------------------------------------------------------------
-- Helper: the customer id for the signed-in auth user.
-- security definer so policies can call it without granting direct table access;
-- search_path is pinned so it cannot be hijacked.
-- ---------------------------------------------------------------------------
create function public.current_customer_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select ci.customer_id
  from public.customer_identities ci
  where ci.auth_user_id = auth.uid()
  limit 1
$$;

revoke all on function public.current_customer_id() from public, anon;
grant execute on function public.current_customer_id() to authenticated;

-- ---------------------------------------------------------------------------
-- Row-level security: a customer can read and edit only their own rows.
-- ---------------------------------------------------------------------------
alter table public.customers enable row level security;
alter table public.customer_identities enable row level security;

create policy customers_select_own on public.customers
  for select to authenticated
  using (id = (select public.current_customer_id()));

create policy customers_update_own on public.customers
  for update to authenticated
  using (id = (select public.current_customer_id()))
  with check (id = (select public.current_customer_id()));

create policy identities_select_own on public.customer_identities
  for select to authenticated
  using (customer_id = (select public.current_customer_id()));

-- Table privileges: remove the platform defaults, then grant the minimum.
-- Customers cannot insert or delete rows, and cannot edit verification, claimed or test flags.
revoke all on public.customers from public, anon, authenticated;
revoke all on public.customer_identities from public, anon, authenticated;

grant select on public.customers to authenticated;
grant update (full_name, phone, preferred_language) on public.customers to authenticated;
grant select on public.customer_identities to authenticated;

-- ---------------------------------------------------------------------------
-- Housekeeping triggers
-- ---------------------------------------------------------------------------
create function public.customers_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  -- A changed phone number is unverified until verified again.
  if new.phone is distinct from old.phone
     and new.phone_verified_at is not distinct from old.phone_verified_at then
    new.phone_verified_at := null;
  end if;
  return new;
end;
$$;

create trigger customers_before_update
  before update on public.customers
  for each row execute function public.customers_before_update();

-- ---------------------------------------------------------------------------
-- First sign-in: create the customer profile and the identity row.
-- If a customer with the same verified email already exists, attach to it instead of failing sign-in.
-- ---------------------------------------------------------------------------
create function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_customer_id uuid;
  v_provider    text;
  v_name        text;
begin
  v_provider := case coalesce(new.raw_app_meta_data ->> 'provider', 'email')
                  when 'google' then 'google'
                  when 'phone'  then 'phone'
                  else 'email'
                end;
  v_name := nullif(coalesce(new.raw_user_meta_data ->> 'full_name',
                            new.raw_user_meta_data ->> 'name'), '');

  if new.email is not null and new.email_confirmed_at is not null then
    select c.id into v_customer_id
    from public.customers c
    where lower(c.email) = lower(new.email)
    limit 1;
  end if;

  if v_customer_id is null then
    insert into public.customers (email, email_verified_at, full_name)
    values (
      case when new.email_confirmed_at is not null then new.email else null end,
      new.email_confirmed_at,
      v_name
    )
    returning id into v_customer_id;
  else
    update public.customers
       set claimed = true,
           email_verified_at = coalesce(email_verified_at, new.email_confirmed_at)
     where id = v_customer_id;
  end if;

  insert into public.customer_identities (customer_id, provider, provider_subject, auth_user_id)
  values (v_customer_id, v_provider, new.id::text, new.id);

  return new;
end;
$$;

revoke all on function public.handle_new_auth_user() from public, anon, authenticated;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

-- ---------------------------------------------------------------------------
-- Health check used by /api/health (Section 13, uptime monitor). Reads nothing sensitive.
-- ---------------------------------------------------------------------------
create function public.health_ping()
returns timestamptz
language sql
stable
set search_path = ''
as $$ select now() $$;

revoke all on function public.health_ping() from public;
grant execute on function public.health_ping() to anon, authenticated;
