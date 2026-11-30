-- Phase 2, part 2: tickets, money, documents and delivery, communication, governance, purge.
-- Spec: Sections 6, 9, 10, 11. Amounts are whole minor units (kobo) with a currency field.

-- ---------------------------------------------------------------------------
-- Governance tables first, so later functions can write to them
-- ---------------------------------------------------------------------------
create table public.audit_log (
  id          bigint generated always as identity primary key,
  occurred_at timestamptz not null default now(),
  actor_type  text not null check (actor_type in ('staff', 'customer', 'system')),
  actor_id    uuid,
  action      text not null,
  entity_type text not null,
  entity_id   uuid,
  detail      jsonb not null default '{}'::jsonb
);
create index audit_log_entity_idx on public.audit_log (entity_type, entity_id);
create index audit_log_time_idx on public.audit_log (occurred_at desc);
create trigger audit_log_append_only before update or delete on public.audit_log
  for each row execute function public.forbid_change_strict();

create function public.audit(p_actor_type text, p_actor_id uuid, p_action text, p_entity_type text, p_entity_id uuid, p_detail jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into public.audit_log (actor_type, actor_id, action, entity_type, entity_id, detail)
  values (p_actor_type, p_actor_id, p_action, p_entity_type, p_entity_id, coalesce(p_detail, '{}'::jsonb))
$$;
revoke all on function public.audit(text, uuid, text, text, uuid, jsonb) from public, anon, authenticated;

-- Records template edits, staff changes and price changes (Section 9). Large and personal bodies are left out.
create function public.audit_row_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare r jsonb; sid uuid := public.staff_id();
begin
  r := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  perform public.audit(case when sid is null then 'system' else 'staff' end, sid,
                       lower(tg_op) || ' ' || tg_table_name, tg_table_name, (r ->> 'id')::uuid,
                       r - 'form_schema' - 'workflow' - 'pricing_rules' - 'labels' - 'instructions' - 'messages' - 'consent_text' - 'scope_statement');
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger audit_service_versions after insert or update or delete on public.service_versions
  for each row execute function public.audit_row_change();
create trigger audit_prices after insert on public.prices
  for each row execute function public.audit_row_change();
create trigger audit_staff_users after insert or update or delete on public.staff_users
  for each row execute function public.audit_row_change();
create trigger audit_services after update on public.services
  for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------------------
-- Tickets (Section 6). The ticket is the central record.
-- ---------------------------------------------------------------------------
create table public.tickets (
  id                 uuid primary key default gen_random_uuid(),
  reference          text not null unique,
  channel            text not null default 'website' check (channel in ('website', 'whatsapp')),
  ticket_type        text not null default 'enquiry' check (ticket_type in ('enquiry', 'service_request', 'support_issue')),
  customer_id        uuid references public.customers (id) on delete set null,
  service_version_id uuid references public.service_versions (id),
  status             text not null default 'new' check (status in (
                       'new', 'awaiting_customer', 'awaiting_payment', 'in_progress', 'in_review',
                       'on_hold', 'delivered', 'completed', 'closed', 'expired')),
  current_stage      text,
  assignee_id        uuid references public.staff_users (id) on delete set null,
  language           text not null default 'en' check (language in ('en', 'yo', 'ha', 'pcm')),
  is_test            boolean not null default false,
  close_reason       text check (close_reason in (
                       'completed', 'customer_confirmed', 'hold_timeout', 'abandoned',
                       'unpaid_expiry', 'cancelled', 'platform_fault')),
  summary            text,
  source_page        text,
  hold_until         timestamptz,
  completed_at       timestamptz,
  purge_due_at       timestamptz,
  purged_at          timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint service_request_has_version check (ticket_type <> 'service_request' or service_version_id is not null)
);
create index tickets_customer_idx on public.tickets (customer_id);
create index tickets_assignee_idx on public.tickets (assignee_id);
create index tickets_status_idx on public.tickets (status);
create index tickets_purge_due_idx on public.tickets (purge_due_at) where purged_at is null;

-- Short reference such as DH-7K4M2. Looped until unused, because five characters can collide at scale.
create function public.tickets_before_write()
returns trigger language plpgsql security definer set search_path = '' as $$
declare ref text;
begin
  if tg_op = 'INSERT' then
    if new.reference is null or new.reference = '' then
      loop
        ref := public.random_code('DH-', 5);
        exit when not exists (select 1 from public.tickets t where t.reference = ref);
      end loop;
      new.reference := ref;
    end if;
  else
    new.reference := old.reference;  -- a reference never changes
  end if;
  new.updated_at := now();
  return new;
end $$;
-- reference is NOT NULL, so give the column a placeholder default that the trigger replaces
alter table public.tickets alter column reference set default '';
create trigger tickets_before_write before insert or update on public.tickets
  for each row execute function public.tickets_before_write();

-- Customer answers. Sensitive fields are encrypted by the server layer before they arrive (amendment A3);
-- the database only ever holds ciphertext for them. Values bind to ticket and field in the server's associated data.
create table public.ticket_answers (
  id           uuid primary key default gen_random_uuid(),
  ticket_id    uuid not null references public.tickets (id),
  field_key    text not null,
  is_sensitive boolean not null default false,
  value        jsonb,
  ciphertext   bytea,
  key_id       text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (ticket_id, field_key),
  constraint answer_shape check (
    (is_sensitive and ciphertext is not null and key_id is not null and value is null)
    or (not is_sensitive and value is not null and ciphertext is null and key_id is null))
);

create table public.ticket_events (
  id                  uuid primary key default gen_random_uuid(),
  ticket_id           uuid not null references public.tickets (id),
  event_type          text not null,
  actor_type          text not null check (actor_type in ('customer', 'staff', 'system')),
  actor_id            uuid,
  payload             jsonb not null default '{}'::jsonb,
  visible_to_customer boolean not null default false,
  created_at          timestamptz not null default now()
);
create index ticket_events_ticket_idx on public.ticket_events (ticket_id, created_at);
create trigger ticket_events_append_only before update or delete on public.ticket_events
  for each row execute function public.forbid_change();

create table public.acknowledgements (
  id              uuid primary key default gen_random_uuid(),
  ticket_id       uuid not null references public.tickets (id),
  kind            text not null check (kind in ('deletion_terms', 'scope_statement')),
  text_version    text not null,
  language        text not null check (language in ('en', 'yo', 'ha', 'pcm')),
  acknowledged_at timestamptz not null default now(),
  unique (ticket_id, kind)
);
create trigger acknowledgements_append_only before update or delete on public.acknowledgements
  for each row execute function public.forbid_change_strict();

-- ---------------------------------------------------------------------------
-- Documents and delivery (Sections 9, 11)
-- ---------------------------------------------------------------------------
create table public.documents (
  id                uuid primary key default gen_random_uuid(),
  ticket_id         uuid not null references public.tickets (id),
  kind              text not null check (kind in ('upload', 'deliverable', 'proof', 'receipt')),
  storage_bucket    text not null default 'ticket-files',
  storage_path      text unique,
  original_filename text,
  mime_type         text,
  size_bytes        bigint check (size_bytes >= 0),
  checksum_sha256   text,
  retention_until   timestamptz,
  deleted_at        timestamptz,
  created_at        timestamptz not null default now()
);
create index documents_ticket_idx on public.documents (ticket_id);

create table public.secure_links (
  id         uuid primary key default gen_random_uuid(),
  ticket_id  uuid not null references public.tickets (id),
  purpose    text not null check (purpose in ('intake', 'consent', 'upload', 'download', 'one_time_secret')),
  token_hash text not null unique,                 -- only a hash of the token is ever stored
  language   text not null default 'en' check (language in ('en', 'yo', 'ha', 'pcm')),
  expires_at timestamptz not null,
  max_uses   int not null default 1 check (max_uses > 0),
  use_count  int not null default 0 check (use_count >= 0),
  used_at    timestamptz,
  created_by uuid references public.staff_users (id),
  created_at timestamptz not null default now(),
  constraint link_uses_within_limit check (use_count <= max_uses)
);

create table public.deliveries (
  id                  uuid primary key default gen_random_uuid(),
  ticket_id           uuid not null references public.tickets (id),
  document_id         uuid references public.documents (id),
  channel             text not null default 'email' check (channel in ('email')),
  status              text not null default 'queued' check (status in ('queued', 'sent', 'delivered', 'bounced', 'failed')),
  provider_message_id text,
  attempts            int not null default 0,
  last_error          text,
  sent_at             timestamptz,
  created_at          timestamptz not null default now()
);

create table public.reminders (
  id            uuid primary key default gen_random_uuid(),
  ticket_id     uuid not null references public.tickets (id),
  kind          text not null check (kind in ('delivery_reminder', 'deletion_warning_1', 'deletion_warning_2', 'post_deletion_notice')),
  scheduled_for timestamptz not null,
  status        text not null default 'scheduled' check (status in ('scheduled', 'sent', 'skipped', 'failed')),
  sent_at       timestamptz,
  unique (ticket_id, kind)
);

create table public.deletion_tasks (
  id                uuid primary key default gen_random_uuid(),
  ticket_id         uuid not null unique references public.tickets (id),
  assigned_staff_id uuid references public.staff_users (id),
  due_at            timestamptz not null,
  status            text not null default 'open' check (status in ('open', 'done', 'waived')),
  attested_at       timestamptz,
  notes             text,
  created_at        timestamptz not null default now(),
  constraint done_needs_attestation check (status <> 'done' or attested_at is not null)
);
create index deletion_tasks_due_idx on public.deletion_tasks (due_at) where status = 'open';

-- ---------------------------------------------------------------------------
-- Money (Section 10)
-- ---------------------------------------------------------------------------
create table public.payment_methods (
  id         uuid primary key default gen_random_uuid(),
  code       text not null unique,
  kind       text not null check (kind in ('manual', 'gateway')),
  name       text not null,
  config     jsonb not null default '{}'::jsonb,  -- business account details, entered by an admin; never shown to visitors
  active     boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.bank_credits (
  id             uuid primary key default gen_random_uuid(),
  credited_at    timestamptz not null,
  amount_minor   bigint not null check (amount_minor > 0),
  currency       text not null default 'NGN',
  narration      text,
  sender_name    text,
  bank_reference text,
  recorded_by    uuid references public.staff_users (id),
  created_at     timestamptz not null default now()
);

create table public.payments (
  id                    uuid primary key default gen_random_uuid(),
  ticket_id             uuid not null references public.tickets (id),
  payment_method_id     uuid not null references public.payment_methods (id),
  reference             text not null unique default public.random_code('PAY-', 8),
  purpose               text not null default 'full' check (purpose in ('pre_check', 'main', 'full', 'deposit')),
  currency              text not null default 'NGN',
  amount_expected_minor bigint not null check (amount_expected_minor >= 0),
  amount_received_minor bigint check (amount_received_minor >= 0),
  status                text not null default 'pending' check (status in (
                          'pending', 'awaiting_confirmation', 'paid', 'underpaid', 'overpaid',
                          'failed', 'refunded', 'partially_refunded', 'expired')),
  sender_name           text,
  claimed_paid_at       timestamptz,
  proof_document_id     uuid references public.documents (id),
  bank_credit_id        uuid unique references public.bank_credits (id),  -- one credit can match only one payment
  confirmed_by          uuid references public.staff_users (id),
  confirmed_at          timestamptz,
  expires_at            timestamptz,
  reopened_by           uuid references public.staff_users (id),
  reopen_reason         text,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint money_in_needs_confirmation check (
    status not in ('paid', 'underpaid', 'overpaid')
    or (confirmed_at is not null and amount_received_minor is not null)),
  constraint reopen_needs_reason check (reopened_by is null or reopen_reason is not null)
);
create index payments_ticket_idx on public.payments (ticket_id);
create index payments_status_idx on public.payments (status);
create function public.payments_touch() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;
create trigger payments_touch before update on public.payments for each row execute function public.payments_touch();

-- The quoted price, frozen on the ticket. Corrections are new lines, never edits.
create table public.price_lines (
  id                     uuid primary key default gen_random_uuid(),
  ticket_id              uuid not null references public.tickets (id),
  line_type              text not null check (line_type in ('base', 'per_unit', 'add_on', 'adjustment', 'discount')),
  description            text not null,
  price_key              text,
  quantity               int not null default 1 check (quantity > 0),
  unit_amount_minor      bigint not null,
  list_unit_amount_minor bigint,               -- the standard price at quote time, kept so a struck-through price can be audited
  amount_minor           bigint not null,
  currency               text not null default 'NGN',
  created_at             timestamptz not null default now()
);
create index price_lines_ticket_idx on public.price_lines (ticket_id);
create trigger price_lines_append_only before update or delete on public.price_lines
  for each row execute function public.forbid_change_strict();

create table public.refunds (
  id             uuid primary key default gen_random_uuid(),
  payment_id     uuid not null references public.payments (id),
  amount_minor   bigint not null check (amount_minor > 0),
  reason         text not null,
  status         text not null default 'requested' check (status in ('requested', 'approved', 'paid', 'rejected')),
  requested_by   uuid references public.staff_users (id),
  approved_by    uuid references public.staff_users (id),
  bank_reference text,
  created_at     timestamptz not null default now(),
  paid_at        timestamptz,
  constraint refund_approval check (status not in ('approved', 'paid') or approved_by is not null)
);

-- ---------------------------------------------------------------------------
-- Communication and the rest of governance
-- ---------------------------------------------------------------------------
create table public.notification_templates (
  id         uuid primary key default gen_random_uuid(),
  key        text not null,
  language   text not null check (language in ('en', 'yo', 'ha', 'pcm')),
  channel    text not null check (channel in ('email', 'whatsapp', 'in_app')),
  subject    text,
  body       text not null,
  active     boolean not null default true,
  created_at timestamptz not null default now(),
  unique (key, language, channel)
);

create table public.notifications (
  id                  uuid primary key default gen_random_uuid(),
  ticket_id           uuid references public.tickets (id),
  customer_id         uuid references public.customers (id) on delete set null,
  template_id         uuid references public.notification_templates (id),
  channel             text not null check (channel in ('email', 'whatsapp', 'in_app')),
  language            text not null default 'en' check (language in ('en', 'yo', 'ha', 'pcm')),
  status              text not null default 'queued' check (status in ('queued', 'sent', 'delivered', 'failed', 'skipped')),
  provider_message_id text,
  sent_at             timestamptz,
  created_at          timestamptz not null default now()
);

-- Consent is recorded only from the customer's own action on the site or a secure link, never by staff (D12).
-- There is deliberately no column for a staff member and no staff channel. Withdrawal is a new row.
create table public.consents (
  id           uuid primary key default gen_random_uuid(),
  customer_id  uuid not null references public.customers (id),
  ticket_id    uuid references public.tickets (id),
  scope        text not null check (scope in ('account_terms', 'service_summary', 'marketing', 'approve_submission')),
  action       text not null default 'given' check (action in ('given', 'withdrawn')),
  text_version text not null,
  language     text not null check (language in ('en', 'yo', 'ha', 'pcm')),
  channel      text not null check (channel in ('website', 'secure_link')),
  created_at   timestamptz not null default now()
);
create index consents_customer_idx on public.consents (customer_id, scope, created_at desc);
create trigger consents_append_only before update or delete on public.consents
  for each row execute function public.forbid_change_strict();

create table public.profile_merges (
  id                  uuid primary key default gen_random_uuid(),
  kept_customer_id    uuid not null references public.customers (id),
  merged_customer_id  uuid not null,              -- no foreign key: the merged profile is removed
  merged_by           uuid not null references public.staff_users (id),
  reason              text not null,
  created_at          timestamptz not null default now()
);
create trigger profile_merges_append_only before update or delete on public.profile_merges
  for each row execute function public.forbid_change_strict();

-- ---------------------------------------------------------------------------
-- Server-only functions (Section 12: sensitive operations go through the server layer)
-- ---------------------------------------------------------------------------

-- Every read of a ticket's sensitive answers is logged before anything is returned.
create function public.read_sensitive_answers(p_ticket_id uuid, p_actor_staff_id uuid, p_reason text)
returns table (field_key text, ciphertext bytea, key_id text)
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(btrim(p_reason), '') = '' then raise exception 'a reason is required to read sensitive answers'; end if;
  perform public.audit('staff', p_actor_staff_id, 'sensitive_read', 'ticket', p_ticket_id,
    jsonb_build_object('reason', p_reason,
      'fields', (select coalesce(jsonb_agg(a.field_key), '[]'::jsonb) from public.ticket_answers a
                  where a.ticket_id = p_ticket_id and a.is_sensitive)));
  return query select a.field_key, a.ciphertext, a.key_id
                 from public.ticket_answers a where a.ticket_id = p_ticket_id and a.is_sensitive;
end $$;
revoke all on function public.read_sensitive_answers(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.read_sensitive_answers(uuid, uuid, text) to service_role;

-- One purge for every way a ticket can end (Section 11). Files in storage are deleted by the server layer first.
-- Leaves the minimal business record: reference, service, price, payment status, dates, file fingerprint, delivery status.
create function public.purge_ticket(p_ticket_id uuid, p_reason text default 'scheduled')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_answers int; v_events int; v_docs int; v_links int; v_reminders int; v_purged timestamptz;
begin
  select purged_at into v_purged from public.tickets where id = p_ticket_id for update;
  if not found then raise exception 'ticket not found'; end if;
  if v_purged is not null then return jsonb_build_object('already_purged', true); end if;

  perform set_config('app.allow_purge', 'on', true);

  delete from public.ticket_answers where ticket_id = p_ticket_id;      get diagnostics v_answers = row_count;
  delete from public.ticket_events  where ticket_id = p_ticket_id;      get diagnostics v_events = row_count;
  delete from public.secure_links   where ticket_id = p_ticket_id;      get diagnostics v_links = row_count;
  delete from public.reminders      where ticket_id = p_ticket_id;      get diagnostics v_reminders = row_count;
  update public.documents set storage_path = null, original_filename = null, deleted_at = coalesce(deleted_at, now())
   where ticket_id = p_ticket_id;                                       get diagnostics v_docs = row_count;
  update public.payments set sender_name = null where ticket_id = p_ticket_id;
  update public.deliveries set last_error = null where ticket_id = p_ticket_id;
  update public.tickets set summary = null, source_page = null, current_stage = null, purged_at = now()
   where id = p_ticket_id;

  insert into public.ticket_events (ticket_id, event_type, actor_type, payload, visible_to_customer)
  values (p_ticket_id, 'purged', 'system', jsonb_build_object('reason', p_reason), true);
  perform set_config('app.allow_purge', 'off', true);

  perform public.audit('system', null, 'ticket_purged', 'ticket', p_ticket_id,
    jsonb_build_object('reason', p_reason, 'answers', v_answers, 'events', v_events, 'documents', v_docs,
                       'secure_links', v_links, 'reminders', v_reminders));
  return jsonb_build_object('answers', v_answers, 'events', v_events, 'documents', v_docs,
                            'secure_links', v_links, 'reminders', v_reminders);
end $$;
revoke all on function public.purge_ticket(uuid, text) from public, anon, authenticated;
grant execute on function public.purge_ticket(uuid, text) to service_role;
