-- Phase 2, part 1: staff, helper functions, service catalogue, price history, settings, public views.
-- Spec: Sections 5, 8, 9. Amendment A1: price amounts live in an append-only history, not in immutable versions.

-- ---------------------------------------------------------------------------
-- Generic guards
-- ---------------------------------------------------------------------------
create function public.forbid_change_strict()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception '% is append-only: % is not allowed', tg_table_name, tg_op;
end $$;

-- Append-only, except while a scheduled purge is running (Section 11: purge leaves a record that it occurred).
create function public.forbid_change()
returns trigger language plpgsql set search_path = '' as $$
begin
  if coalesce(current_setting('app.allow_purge', true), '') = 'on' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  raise exception '% is append-only: % is not allowed', tg_table_name, tg_op;
end $$;

create function public.random_code(p_prefix text, p_len int)
returns text language plpgsql volatile set search_path = '' as $$
declare
  alphabet constant text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';  -- no 0, O, 1, I, L
  bytes bytea := uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid());
  code text := p_prefix;
  i int;
begin
  for i in 0 .. p_len - 1 loop
    code := code || substr(alphabet, (get_byte(bytes, i) % 31) + 1, 1);
  end loop;
  return code;
end $$;

-- ---------------------------------------------------------------------------
-- Staff (Section 5). Staff are created by an admin and need two-step verification (aal2) for any data access.
-- ---------------------------------------------------------------------------
create table public.staff_users (
  id           uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique references auth.users (id) on delete set null,
  email        text not null,
  full_name    text,
  role         text not null check (role in ('admin', 'operator', 'reviewer')),
  languages    text[] not null default array['en'],
  active       boolean not null default true,
  invited_by   uuid references public.staff_users (id),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create unique index staff_users_email_unique on public.staff_users (email);

-- Normalise the email and link an existing sign-in account if one already uses that address.
create function public.staff_users_before_write()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.email := lower(btrim(new.email));
  new.updated_at := now();
  if new.auth_user_id is null then
    select u.id into new.auth_user_id from auth.users u
     where lower(u.email) = new.email and u.email_confirmed_at is not null limit 1;
  end if;
  return new;
end $$;
create trigger staff_users_before_write before insert or update on public.staff_users
  for each row execute function public.staff_users_before_write();

-- At least one active admin must always remain.
create function public.staff_users_keep_an_admin()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.role = 'admin' and old.active
     and (tg_op = 'DELETE' or new.role <> 'admin' or not new.active) then
    if not exists (select 1 from public.staff_users s where s.id <> old.id and s.role = 'admin' and s.active) then
      raise exception 'at least one active admin must remain';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger staff_users_keep_an_admin before update or delete on public.staff_users
  for each row execute function public.staff_users_keep_an_admin();

-- Who is the signed-in staff member? Returns nothing unless two-step verification was completed (aal2).
create function public.staff_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select s.id from public.staff_users s
   where s.auth_user_id = auth.uid() and s.active and (auth.jwt() ->> 'aal') = 'aal2'
$$;
create function public.staff_role()
returns text language sql stable security definer set search_path = '' as $$
  select s.role from public.staff_users s
   where s.auth_user_id = auth.uid() and s.active and (auth.jwt() ->> 'aal') = 'aal2'
$$;
revoke all on function public.staff_id(), public.staff_role() from public, anon;
grant execute on function public.staff_id(), public.staff_role() to authenticated;

-- First sign-in: a staff email links to its staff record and never gets a customer profile (Section 5, separate accounts).
create or replace function public.handle_new_auth_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_customer_id uuid;
  v_provider    text;
  v_name        text;
  v_staff_id    uuid;
begin
  if new.email is not null and new.email_confirmed_at is not null then
    select s.id into v_staff_id from public.staff_users s
     where s.email = lower(new.email) and s.active limit 1;
    if v_staff_id is not null then
      update public.staff_users set auth_user_id = new.id where id = v_staff_id and auth_user_id is null;
      return new;
    end if;
  end if;

  v_provider := case coalesce(new.raw_app_meta_data ->> 'provider', 'email')
                  when 'google' then 'google' when 'phone' then 'phone' else 'email' end;
  v_name := nullif(coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'), '');

  if new.email is not null and new.email_confirmed_at is not null then
    select c.id into v_customer_id from public.customers c where lower(c.email) = lower(new.email) limit 1;
  end if;

  if v_customer_id is null then
    insert into public.customers (email, email_verified_at, full_name)
    values (case when new.email_confirmed_at is not null then new.email else null end, new.email_confirmed_at, v_name)
    returning id into v_customer_id;
  else
    update public.customers set claimed = true,
           email_verified_at = coalesce(email_verified_at, new.email_confirmed_at)
     where id = v_customer_id;
  end if;

  insert into public.customer_identities (customer_id, provider, provider_subject, auth_user_id)
  values (v_customer_id, v_provider, new.id::text, new.id);
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- Service catalogue (Sections 4, 8, 9)
-- ---------------------------------------------------------------------------
create table public.service_categories (
  id         uuid primary key default gen_random_uuid(),
  slug       text not null unique,
  labels     jsonb not null default '{}'::jsonb,
  sort_order int not null default 0,
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.services (
  id                 uuid primary key default gen_random_uuid(),
  category_id        uuid not null references public.service_categories (id),
  slug               text not null unique,
  door               smallint not null default 1 check (door in (1, 2, 3)),
  service_class      text not null check (service_class in ('remote', 'partial', 'in_person')),
  status             text not null default 'draft' check (status in ('draft', 'active', 'paused', 'retired')),
  opens_at           timestamptz,
  closes_at          timestamptz,
  official_url       text,
  last_verified_at   timestamptz,
  verify_by          timestamptz,
  current_version_id uuid,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create table public.service_versions (
  id             uuid primary key default gen_random_uuid(),
  service_id     uuid not null references public.services (id),
  version_number int not null check (version_number > 0),
  status         text not null default 'draft'
                 check (status in ('draft', 'in_review', 'approved', 'published', 'superseded')),
  form_schema    jsonb not null default '{}'::jsonb,
  workflow       jsonb not null default '{}'::jsonb,
  pricing_rules  jsonb not null default '{}'::jsonb,  -- structure only; amounts come from public.prices (amendment A1)
  delivery_mode  text not null default 'attachment' check (delivery_mode in ('attachment', 'expiring_link')),
  grace_days     int not null default 7 check (grace_days between 1 and 30),
  created_by     uuid references public.staff_users (id),
  approved_by    uuid references public.staff_users (id),
  published_by   uuid references public.staff_users (id),
  approved_at    timestamptz,
  published_at   timestamptz,
  created_at     timestamptz not null default now(),
  unique (service_id, version_number)
);

alter table public.services
  add constraint services_current_version_fk foreign key (current_version_id) references public.service_versions (id);

-- Published versions are immutable. Publishing needs an approver and a different publisher (Section 8).
create function public.service_versions_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'draft' then raise exception 'new service versions start as drafts'; end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.status in ('published', 'superseded') then raise exception 'published service versions cannot be deleted'; end if;
    return old;
  end if;

  if old.status in ('published', 'superseded') then
    if old.status = 'published' and new.status = 'superseded'
       and (to_jsonb(new) - 'status') = (to_jsonb(old) - 'status') then
      return new;
    end if;
    raise exception 'published service versions are immutable';
  end if;

  if new.status = 'approved' and old.status <> 'approved' then
    if new.approved_by is null then raise exception 'approval must record who approved'; end if;
    if auth.uid() is not null and new.approved_by is distinct from public.staff_id() then
      raise exception 'approved_by must be the signed-in staff member';
    end if;
    new.approved_at := coalesce(new.approved_at, now());
  end if;

  if new.status = 'published' then
    if old.status <> 'approved' then raise exception 'a version must be approved before it is published'; end if;
    if new.approved_by is null or new.published_by is null then raise exception 'publishing needs an approver and a publisher'; end if;
    if new.approved_by = new.published_by then raise exception 'the approver and the publisher must be different people'; end if;
    if auth.uid() is not null and new.published_by is distinct from public.staff_id() then
      raise exception 'published_by must be the signed-in staff member';
    end if;
    new.published_at := coalesce(new.published_at, now());
  end if;
  return new;
end $$;
create trigger service_versions_guard before insert or update or delete on public.service_versions
  for each row execute function public.service_versions_guard();

-- After publishing: older published versions become superseded and the service points at the new one.
create function public.service_versions_after_publish()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'published' and old.status <> 'published' then
    update public.service_versions set status = 'superseded'
     where service_id = new.service_id and status = 'published' and id <> new.id;
    update public.services set current_version_id = new.id, updated_at = now() where id = new.service_id;
  end if;
  return new;
end $$;
create trigger service_versions_after_publish after update on public.service_versions
  for each row execute function public.service_versions_after_publish();

create table public.service_translations (
  id                 uuid primary key default gen_random_uuid(),
  service_version_id uuid not null references public.service_versions (id),
  language           text not null check (language in ('en', 'yo', 'ha', 'pcm')),
  labels             jsonb not null default '{}'::jsonb,
  instructions       jsonb not null default '{}'::jsonb,
  consent_text       text,
  messages           jsonb not null default '{}'::jsonb,
  scope_statement    text,
  complete           boolean not null default false,
  reviewed_by        uuid references public.staff_users (id),
  reviewed_at        timestamptz,
  created_at         timestamptz not null default now(),
  unique (service_version_id, language),
  -- A language is published only when complete and reviewed by a second fluent person (Section 7).
  constraint translation_complete_needs_review check (not complete or reviewed_by is not null)
);

create function public.service_translations_frozen()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_status text;
begin
  select status into v_status from public.service_versions where id = coalesce(old.service_version_id, new.service_version_id);
  if v_status in ('published', 'superseded') then
    raise exception 'translations of a published version are frozen; create a new version';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger service_translations_frozen before update or delete on public.service_translations
  for each row execute function public.service_translations_frozen();

create table public.audio_clips (
  id                 uuid primary key default gen_random_uuid(),
  service_version_id uuid not null references public.service_versions (id),
  step_key           text not null,
  language           text not null check (language in ('en', 'yo', 'ha', 'pcm')),
  storage_path       text not null,
  duration_seconds   int check (duration_seconds > 0),
  size_bytes         int check (size_bytes > 0),
  created_by         uuid references public.staff_users (id),
  created_at         timestamptz not null default now(),
  unique (service_version_id, step_key, language)
);

-- ---------------------------------------------------------------------------
-- Price history (amendment A1). Append-only; a change is a new row. Each ticket freezes its quote in price_lines.
-- The struck-through old price is shown only while a promotion with an end date is active.
-- ---------------------------------------------------------------------------
create table public.prices (
  id               uuid primary key default gen_random_uuid(),
  service_id       uuid not null references public.services (id),
  price_key        text not null default 'base',
  currency         text not null default 'NGN',
  list_price_minor bigint not null check (list_price_minor >= 0),
  sale_price_minor bigint,
  sale_label       text,
  sale_starts_at   timestamptz,
  sale_ends_at     timestamptz,
  effective_from   timestamptz not null default now(),
  reason           text,
  created_by       uuid references public.staff_users (id),
  created_at       timestamptz not null default now(),
  constraint sale_is_complete check (
    (sale_price_minor is null and sale_label is null and sale_starts_at is null and sale_ends_at is null)
    or (sale_price_minor is not null and sale_label is not null and sale_starts_at is not null and sale_ends_at is not null)),
  constraint sale_is_a_discount check (sale_price_minor is null or (sale_price_minor >= 0 and sale_price_minor < list_price_minor)),
  constraint sale_has_a_window check (sale_ends_at is null or sale_ends_at > sale_starts_at)
);
create index prices_lookup_idx on public.prices (service_id, price_key, effective_from desc);
create trigger prices_append_only before update or delete on public.prices
  for each row execute function public.forbid_change_strict();

-- ---------------------------------------------------------------------------
-- Settings the admin can adjust (defaults proposed in the design conversation)
-- ---------------------------------------------------------------------------
create table public.app_settings (
  key         text primary key,
  value       jsonb not null,
  description text,
  updated_by  uuid references public.staff_users (id),
  updated_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Public views: only safe columns, readable by visitors. They run with the owner's rights on purpose,
-- so the underlying tables stay closed. A service past its verify-by date disappears automatically (Section 8).
-- ---------------------------------------------------------------------------
create view public.available_services with (security_invoker = false) as
select s.id, s.slug, s.door, s.service_class, s.official_url, s.current_version_id,
       c.slug as category_slug, c.labels as category_labels
  from public.services s
  join public.service_categories c on c.id = s.category_id
 where s.status = 'active' and c.active
   and s.current_version_id is not null
   and (s.opens_at is null or s.opens_at <= now())
   and (s.closes_at is null or s.closes_at > now())
   and (s.verify_by is null or s.verify_by > now());

create view public.published_service_versions with (security_invoker = false) as
select v.id, v.service_id, v.version_number, v.form_schema, v.pricing_rules, v.delivery_mode, v.grace_days
  from public.service_versions v
  join public.available_services a on a.current_version_id = v.id;

create view public.published_service_translations with (security_invoker = false) as
select t.service_version_id, t.language, t.labels, t.instructions, t.consent_text, t.messages, t.scope_statement
  from public.service_translations t
  join public.published_service_versions v on v.id = t.service_version_id
 where t.complete;

create view public.current_prices with (security_invoker = false) as
select distinct on (p.service_id, p.price_key)
       p.service_id, p.price_key, p.currency, p.list_price_minor,
       case when p.sale_price_minor is not null and now() >= p.sale_starts_at and now() < p.sale_ends_at
            then p.sale_price_minor else p.list_price_minor end as offer_price_minor,
       (p.sale_price_minor is not null and now() >= p.sale_starts_at and now() < p.sale_ends_at) as on_sale,
       case when now() >= p.sale_starts_at and now() < p.sale_ends_at then p.sale_label end as sale_label,
       case when now() >= p.sale_starts_at and now() < p.sale_ends_at then p.sale_ends_at end as sale_ends_at
  from public.prices p
 where p.effective_from <= now()
 order by p.service_id, p.price_key, p.effective_from desc, p.created_at desc;
