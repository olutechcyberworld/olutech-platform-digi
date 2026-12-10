-- Staff session limits (patch 0011a). A staff sign-in used to last until the person signed out: the second step (the
-- authenticator code) was asked once, and a copied or abandoned session kept working. Now a staff session is a row that
-- the database itself checks. It is refused when the person has been idle too long (setting staff_idle_minutes, default
-- 10) or has been signed in too long (setting staff_session_hours, default 4), whatever the token says.
-- The row is started only by the server layer, right after it has seen a correct authenticator code, and never revived
-- once it has expired, so a copied token cannot start or extend a session. Signing out deletes the row, so a copied
-- access token stops working for staff functions at once instead of at its expiry. A person has one live staff session:
-- starting a new one ends the others.
-- Staff requests also carry a proof that only our server can make (an HMAC of the session id, with a key held as a
-- hosting secret and in the table server_secrets). Without it, a sign-in token copied from a browser cannot call the
-- staff functions directly at the database; it can only be used through our own screens, under the limits above.
-- IMPORTANT: after running this file, set the proof key (docs/START-HERE.md, Part 2). Until the same key is in
-- server_secrets and in the hosting settings, nobody can use the staff area.
-- Safe to run twice. Wrapped in a transaction. Anyone signed in as staff when this runs is signed out of the staff area
-- once and signs in again.
begin;

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

insert into public.app_settings (key, value, description) values
  ('staff_idle_minutes', '10', 'Minutes without activity before a staff session ends (2 to 60).'),
  ('staff_session_hours', '4', 'Hours a staff session may last in total before the person must sign in again (1 to 24).')
on conflict (key) do nothing;

create table if not exists public.staff_sessions (
  session_id   uuid primary key,                 -- the session_id claim of the sign-in token
  staff_id     uuid not null references public.staff_users (id) on delete cascade,
  started_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index if not exists staff_sessions_staff_idx on public.staff_sessions (staff_id);
alter table public.staff_sessions enable row level security;
revoke all on public.staff_sessions from public, anon, authenticated;

-- Secrets that only the database's own functions may read. The owner puts the staff proof key here by hand, once.
create table if not exists public.server_secrets (
  name       text primary key,
  value      text not null check (length(value) >= 32),
  created_at timestamptz not null default now()
);
alter table public.server_secrets enable row level security;
revoke all on public.server_secrets from public, anon, authenticated;

-- The two limits, in seconds, read from the settings and kept inside safe bounds.
create or replace function public.staff_session_limits()
returns table (idle_seconds int, limit_seconds int)
language sql stable security definer set search_path = '' as $$
  select least(greatest(coalesce((select (s.value #>> '{}')::int from public.app_settings s where s.key = 'staff_idle_minutes'), 10), 2), 60) * 60,
         least(greatest(coalesce((select (s.value #>> '{}')::int from public.app_settings s where s.key = 'staff_session_hours'), 4), 1), 24) * 3600
$$;
revoke all on function public.staff_session_limits() from public, anon, authenticated;

-- The session id of the current token, or null when the token carries none (such a token is never accepted for staff).
create or replace function public.current_session_id()
returns uuid language sql stable set search_path = '' as $$
  select case when (auth.jwt() ->> 'session_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              then (auth.jwt() ->> 'session_id')::uuid end
$$;
revoke all on function public.current_session_id() from public, anon, authenticated;

-- Did this request carry the proof our server makes for this session? The proof is an HMAC-SHA256 of
-- "<session id>:<five-minute bucket>" under the staff proof key, sent in the x-staff-proof header. The current and the
-- previous bucket are accepted, so a proof is good for at most ten minutes. No key in the table means no proof is accepted.
create or replace function public.staff_proof_ok(p_session uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare v_header text; v_bucket bigint := floor(extract(epoch from now()) / 300)::bigint; v_key text;
begin
  select k.value into v_key from public.server_secrets k where k.name = 'staff_proof_key';
  if v_key is null or p_session is null then return false; end if;
  v_header := coalesce(nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-staff-proof', '');
  if v_header = '' then return false; end if;
  return v_header = encode(extensions.hmac(p_session::text || ':' || v_bucket, v_key, 'sha256'), 'hex')
      or v_header = encode(extensions.hmac(p_session::text || ':' || (v_bucket - 1), v_key, 'sha256'), 'hex');
exception when others then
  return false;
end $$;
revoke all on function public.staff_proof_ok(uuid) from public, anon, authenticated;

create or replace function public.staff_session_live(p_staff uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
      from public.staff_sessions q cross join lateral public.staff_session_limits() l
     where q.staff_id = p_staff
       and q.session_id = public.current_session_id()
       and q.last_seen_at > now() - make_interval(secs => l.idle_seconds)
       and q.started_at > now() - make_interval(secs => l.limit_seconds)
       and public.staff_proof_ok(q.session_id))
$$;
revoke all on function public.staff_session_live(uuid) from public, anon, authenticated;

-- Who is the signed-in staff member? Nothing unless the second step was completed AND the staff session is live.
-- Every staff function and every staff row-level rule goes through these two, so the limits apply everywhere.
create or replace function public.staff_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select s.id from public.staff_users s
   where s.auth_user_id = auth.uid() and s.active and (auth.jwt() ->> 'aal') = 'aal2'
     and public.staff_session_live(s.id)
$$;
create or replace function public.staff_role()
returns text language sql stable security definer set search_path = '' as $$
  select s.role from public.staff_users s
   where s.auth_user_id = auth.uid() and s.active and (auth.jwt() ->> 'aal') = 'aal2'
     and public.staff_session_live(s.id)
$$;

-- Server layer only, called right after it has seen a correct authenticator code for this session. This is the only way
-- a staff session starts. A code on a session that already has a row restarts it, because the person has just proved
-- themselves again.
create or replace function public.start_staff_session(p_auth_user_id uuid, p_session_id uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_staff uuid; v_others int;
begin
  if p_auth_user_id is null or p_session_id is null then raise exception 'staff_session: invalid_session'; end if;
  select s.id into v_staff from public.staff_users s where s.auth_user_id = p_auth_user_id and s.active;
  if v_staff is null then raise exception 'staff_session: not_staff'; end if;
  -- One live staff session per person: signing in again ends any other, so a copy of the old one stops working.
  delete from public.staff_sessions where staff_id = v_staff and session_id <> p_session_id;
  get diagnostics v_others = row_count;
  insert into public.staff_sessions (session_id, staff_id, started_at, last_seen_at) values (p_session_id, v_staff, now(), now())
  on conflict (session_id) do update set staff_id = excluded.staff_id, started_at = now(), last_seen_at = now();
  -- Old rows are no use to anyone.
  delete from public.staff_sessions where last_seen_at < now() - interval '2 days';
  perform public.audit('staff', v_staff, 'staff session started', 'staff_sessions', p_session_id, jsonb_build_object('other_sessions_ended', v_others));
  return v_staff;
end $$;
revoke all on function public.start_staff_session(uuid, uuid) from public, anon, authenticated;
grant execute on function public.start_staff_session(uuid, uuid) to service_role;

-- Called by the staff screens on every request and by the "I am still here" button. It extends a live session and never
-- revives an expired one. It always answers, so the screens can tell the person why the session ended.
create or replace function public.touch_staff_session()
returns table (out_live boolean, out_idle_seconds int, out_limit_seconds_left int, out_reason text)
language plpgsql security definer set search_path = '' as $$
declare
  v_staff uuid; v_sid uuid := public.current_session_id(); r record; l record; v_left int;
begin
  select * into l from public.staff_session_limits();
  select s.id into v_staff from public.staff_users s where s.auth_user_id = auth.uid() and s.active and (auth.jwt() ->> 'aal') = 'aal2';
  if v_staff is null or v_sid is null then
    return query select false, l.idle_seconds, 0, 'none'::text; return;
  end if;
  select q.started_at, q.last_seen_at into r from public.staff_sessions q where q.session_id = v_sid and q.staff_id = v_staff for update;
  if not found then
    return query select false, l.idle_seconds, 0, 'none'::text; return;
  end if;
  if r.started_at <= now() - make_interval(secs => l.limit_seconds) then
    return query select false, l.idle_seconds, 0, 'limit'::text; return;
  end if;
  if r.last_seen_at <= now() - make_interval(secs => l.idle_seconds) then
    return query select false, l.idle_seconds, 0, 'idle'::text; return;
  end if;
  -- The clocks are fine, but the request did not carry our proof (or the proof key is not set up). Nothing is extended.
  if not public.staff_proof_ok(v_sid) then
    return query select false, l.idle_seconds, 0, 'proof'::text; return;
  end if;
  update public.staff_sessions set last_seen_at = now() where session_id = v_sid;
  v_left := greatest(0, floor(extract(epoch from (r.started_at + make_interval(secs => l.limit_seconds) - now())))::int);
  return query select true, l.idle_seconds, v_left, 'live'::text;
end $$;
revoke all on function public.touch_staff_session() from public, anon;
grant execute on function public.touch_staff_session() to authenticated;

-- Sign-out and session end: the row goes, so a copied access token stops working for staff functions at once.
-- Harmless for a customer, who has no row.
create or replace function public.end_staff_session()
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if public.current_session_id() is not null then
    delete from public.staff_sessions where session_id = public.current_session_id();
  end if;
end $$;
revoke all on function public.end_staff_session() from public, anon;
grant execute on function public.end_staff_session() to authenticated;

insert into public.applied_migrations (filename) values ('20261208000100_staff_session_limits.sql')
on conflict (filename) do nothing;

commit;
