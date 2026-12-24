-- Patch 0036: the database side of the secure form link for WhatsApp customers.
-- The link holds only a hash and a phone number. No customer record is made until the person submits the form.
begin;

alter table public.secure_links add column if not exists revoked_at timestamptz;
alter table public.secure_links add column if not exists phone text;

create or replace function public.issue_intake_link(p_service_id uuid, p_phone text, p_token_hash text, p_language text default 'en')
returns table (out_reference text, out_expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  v_staff uuid := public.staff_id();
  v_phone text := regexp_replace(coalesce(p_phone, ''), '[\s()-]', '', 'g');
  v_version uuid; v_ticket uuid; v_ref text;
  v_exp timestamptz := now() + interval '24 hours';
begin
  if v_staff is null or public.staff_role() not in ('admin', 'operator') then raise exception 'issue_intake_link: not_allowed'; end if;
  if v_phone ~ '^0[0-9]{10}$' then v_phone := '+234' || substr(v_phone, 2); end if;
  if v_phone !~ '^\+[0-9]{10,15}$' then raise exception 'issue_intake_link: invalid_phone'; end if;
  if coalesce(p_token_hash, '') !~ '^[0-9a-f]{64}$' then raise exception 'issue_intake_link: invalid_token'; end if;
  if coalesce(p_language, '') not in ('en', 'yo', 'ha', 'pcm') then raise exception 'issue_intake_link: invalid_language'; end if;
  select a.current_version_id into v_version from public.available_services a where a.id = p_service_id;
  if v_version is null then raise exception 'issue_intake_link: service_not_available'; end if;

  -- Sending again to the same number for the same service replaces the old link and keeps one request.
  select l.ticket_id into v_ticket from public.secure_links l join public.tickets t on t.id = l.ticket_id
   where l.purpose = 'intake' and l.phone = v_phone and l.use_count = 0
     and t.service_version_id = v_version and t.status = 'awaiting_customer'
   order by l.created_at desc limit 1;
  if v_ticket is null then
    insert into public.tickets (channel, ticket_type, service_version_id, status, language)
    values ('whatsapp', 'service_request', v_version, 'awaiting_customer', p_language)
    returning id into v_ticket;
  end if;
  update public.secure_links set revoked_at = now() where ticket_id = v_ticket and purpose = 'intake' and revoked_at is null;
  insert into public.secure_links (ticket_id, purpose, token_hash, expires_at, created_by, phone)
  values (v_ticket, 'intake', p_token_hash, v_exp, v_staff, v_phone);
  select t.reference into v_ref from public.tickets t where t.id = v_ticket;
  perform public.audit('staff', v_staff, 'issue intake link', 'tickets', v_ticket, '{}'::jsonb);
  return query select v_ref, v_exp;
end $$;

-- Reads a link without using it up: message previews and scanners open links too.
create or replace function public.open_intake_link(p_token_hash text)
returns table (out_reference text, out_version_id uuid, out_language text)
language sql stable security definer set search_path = '' as $$
  select t.reference, t.service_version_id, t.language
    from public.secure_links l join public.tickets t on t.id = l.ticket_id
   where l.token_hash = p_token_hash and l.purpose = 'intake' and l.revoked_at is null
     and l.use_count < l.max_uses and l.expires_at > now() and t.status = 'awaiting_customer';
$$;

revoke all on function public.issue_intake_link(uuid, text, text, text), public.open_intake_link(text) from public, anon, authenticated;
grant execute on function public.issue_intake_link(uuid, text, text, text) to authenticated;
grant execute on function public.open_intake_link(text) to service_role;

insert into public.applied_migrations (filename) values ('20261229000100_intake_links.sql')
on conflict (filename) do nothing;

commit;
