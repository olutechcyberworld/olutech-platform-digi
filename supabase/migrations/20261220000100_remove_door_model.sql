-- Phase 3, the door model is removed from the cafe (patch 0017, after the separation of patch 0016).
-- The cafe is now a platform of its own (docs/ARCHITECTURE.md, amendment A25). Research and the lab are separate systems, so
-- nothing here is split by door any more. This migration removes the door model that patch 0013 added, as a forward
-- migration (the tag pre-separation-2026-12-19 still holds every earlier file):
--   1. staff_assignments keeps one row per person and role: the door column goes and rows that differed only by door collapse.
--   2. The door lock goes: ticket_door and staff_serves_door are dropped, and every staff function that called them is
--      redefined without the door check. These are the definitions from patch 0013 with the door lines removed and nothing
--      else changed, so an operator is limited by ownership alone (the request is unassigned or assigned to them).
--   3. The admin's team functions take a list of roles, not role-and-door pairs.
--   4. services.door is dropped, with the four views that depend on it recreated and granted as before.
-- No customer data is touched. Safe to run twice. Wrapped in a transaction.
begin;

-- ---------------------------------------------------------------------------
-- 1. Assignments: one row per person and role
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'staff_assignments' and column_name = 'door') then
    -- Rows that differed only by door collapse into one. The role summary on staff_users is unchanged by this: every person
    -- keeps each role they held in any door.
    delete from public.staff_assignments a using public.staff_assignments b
     where a.staff_id = b.staff_id and a.role = b.role and a.ctid > b.ctid;
    alter table public.staff_assignments drop column door;
    alter table public.staff_assignments add primary key (staff_id, role);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. The staff functions without the door check
-- ---------------------------------------------------------------------------
-- Direct reads of a ticket's rows (answers, events, payments, documents) are allowed to an operator only for a ticket
-- assigned to them.
create or replace function public.staff_ticket_access(p_ticket_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select case public.staff_role()
           when 'admin' then true
           when 'operator' then exists (select 1 from public.tickets t where t.id = p_ticket_id and t.assignee_id = public.staff_id())
           else false end
$$;

create or replace function public.confirm_payment(p_payment_id uuid, p_bank_credit_id uuid)
returns table (out_status text, out_amount_received_minor bigint, out_amount_expected_minor bigint)
language plpgsql security definer set search_path = '' as $$
declare
  v_staff uuid := public.require_cashier();
  v_role text := public.staff_role();
  v_pay record; v_credit record; v_status text; v_days int;
begin
  select p.id, p.status, p.currency, p.amount_expected_minor, p.created_at, p.reference, t.id as ticket_id, t.status as ticket_status, t.assignee_id
    into v_pay
    from public.payments p join public.tickets t on t.id = p.ticket_id
   where p.id = p_payment_id and t.purged_at is null
     for update of p;
  if not found then raise exception 'confirm_payment: payment_not_found'; end if;
  if v_role = 'operator' and v_pay.assignee_id is not null and v_pay.assignee_id <> v_staff then raise exception 'confirm_payment: not_your_ticket'; end if;
  if v_pay.status not in ('pending', 'awaiting_confirmation') then raise exception 'confirm_payment: not_confirmable'; end if;

  select c.id, c.amount_minor, c.currency, c.credited_at into v_credit from public.bank_credits c where c.id = p_bank_credit_id for update;
  if not found then raise exception 'confirm_payment: credit_not_found'; end if;
  if v_credit.currency <> v_pay.currency then raise exception 'confirm_payment: currency_mismatch'; end if;
  if exists (select 1 from public.payments o where o.bank_credit_id = v_credit.id)
     or exists (select 1 from public.payment_topups x where x.bank_credit_id = v_credit.id) then
    raise exception 'confirm_payment: credit_already_used';
  end if;
  -- The payment reference is made when the request is submitted, so money that arrived earlier cannot be for this request.
  if v_credit.credited_at < v_pay.created_at - interval '1 hour' then raise exception 'confirm_payment: credit_before_request'; end if;

  v_status := case when v_credit.amount_minor = v_pay.amount_expected_minor then 'paid'
                   when v_credit.amount_minor < v_pay.amount_expected_minor then 'underpaid'
                   else 'overpaid' end;

  -- An underpayment starts the settle-by clock: the customer tops up or asks for a refund before it ends.
  v_days := least(greatest(coalesce((select (s.value #>> '{}')::int from public.app_settings s where s.key = 'underpaid_settle_days'), 3), 1), 7);
  update public.payments
     set status = v_status, amount_received_minor = v_credit.amount_minor, bank_credit_id = v_credit.id,
         confirmed_by = v_staff, confirmed_at = now(), topup_claimed_at = null,
         settle_by = case when v_status = 'underpaid' then now() + make_interval(days => v_days) else null end
   where id = v_pay.id;

  -- Work begins only after money is confirmed (Section 10). An underpayment leaves the ticket waiting for payment.
  if v_status in ('paid', 'overpaid') and v_pay.ticket_status = 'awaiting_payment' then
    update public.tickets set status = 'in_progress', current_stage = 'paid', assignee_id = coalesce(assignee_id, v_staff) where id = v_pay.ticket_id;
  end if;

  insert into public.ticket_events (ticket_id, event_type, actor_type, actor_id, payload, visible_to_customer)
  values (v_pay.ticket_id, case when v_status = 'underpaid' then 'payment_underpaid' else 'payment_confirmed' end, 'staff', v_staff,
          jsonb_build_object('payment_reference', v_pay.reference, 'status', v_status, 'amount_received_minor', v_credit.amount_minor,
                             'amount_expected_minor', v_pay.amount_expected_minor, 'currency', v_pay.currency,
                             'shortfall_minor', greatest(v_pay.amount_expected_minor - v_credit.amount_minor, 0)), true);
  perform public.audit('staff', v_staff, 'confirm payment', 'payments', v_pay.id,
                       jsonb_build_object('status', v_status, 'bank_credit_id', v_credit.id, 'amount_received_minor', v_credit.amount_minor,
                                          'amount_expected_minor', v_pay.amount_expected_minor));
  return query select v_status, v_credit.amount_minor, v_pay.amount_expected_minor;
end $$;

create or replace function public.reopen_payment(p_payment_id uuid, p_reason text)
returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  v_staff uuid := public.require_cashier();
  v_role text := public.staff_role();
  v_reason text := btrim(coalesce(p_reason, ''));
  v_pay record; v_hours int; v_exp timestamptz;
begin
  if length(v_reason) not between 5 and 300 then raise exception 'reopen_payment: invalid_reason'; end if;
  select p.id, p.status, p.reference, t.id as ticket_id, t.status as ticket_status, t.assignee_id
    into v_pay
    from public.payments p join public.tickets t on t.id = p.ticket_id
   where p.id = p_payment_id and t.purged_at is null
     for update of p;
  if not found then raise exception 'reopen_payment: payment_not_found'; end if;
  if v_role = 'operator' and v_pay.assignee_id is not null and v_pay.assignee_id <> v_staff then raise exception 'reopen_payment: not_your_ticket'; end if;
  if v_pay.status <> 'expired' then raise exception 'reopen_payment: not_expired'; end if;

  v_hours := coalesce((select (s.value #>> '{}')::int from public.app_settings s where s.key = 'unpaid_expiry_hours'), 72);
  v_exp := now() + make_interval(hours => v_hours);
  update public.payments set status = 'pending', expires_at = v_exp, reopened_by = v_staff, reopen_reason = v_reason where id = v_pay.id;
  if v_pay.ticket_status = 'expired' then
    update public.tickets set status = 'awaiting_payment', current_stage = 'payment', close_reason = null, purge_due_at = null where id = v_pay.ticket_id;
  end if;

  insert into public.ticket_events (ticket_id, event_type, actor_type, actor_id, payload, visible_to_customer)
  values (v_pay.ticket_id, 'payment_reopened', 'staff', v_staff, jsonb_build_object('payment_reference', v_pay.reference, 'expires_at', v_exp), true);
  perform public.audit('staff', v_staff, 'reopen payment', 'payments', v_pay.id, jsonb_build_object('reason', v_reason, 'expires_at', v_exp));
  return v_exp;
end $$;

create or replace function public.confirm_topup(p_payment_id uuid, p_bank_credit_id uuid)
returns table (out_status text, out_amount_received_minor bigint, out_amount_expected_minor bigint)
language plpgsql security definer set search_path = '' as $$
declare
  v_staff uuid := public.require_cashier();
  v_role text := public.staff_role();
  v_pay record; v_credit record; v_total bigint; v_status text;
begin
  select p.id, p.status, p.currency, p.amount_expected_minor, p.amount_received_minor, p.created_at, p.reference,
         t.id as ticket_id, t.status as ticket_status, t.assignee_id
    into v_pay
    from public.payments p join public.tickets t on t.id = p.ticket_id
   where p.id = p_payment_id and t.purged_at is null
     for update of p;
  if not found then raise exception 'confirm_topup: payment_not_found'; end if;
  if v_role = 'operator' and v_pay.assignee_id is not null and v_pay.assignee_id <> v_staff then raise exception 'confirm_topup: not_your_ticket'; end if;
  if v_pay.status <> 'underpaid' then raise exception 'confirm_topup: not_underpaid'; end if;
  if exists (select 1 from public.refunds r where r.payment_id = v_pay.id and r.status in ('requested', 'approved')) then
    raise exception 'confirm_topup: refund_pending';
  end if;

  select c.id, c.amount_minor, c.currency, c.credited_at into v_credit from public.bank_credits c where c.id = p_bank_credit_id for update;
  if not found then raise exception 'confirm_topup: credit_not_found'; end if;
  if v_credit.currency <> v_pay.currency then raise exception 'confirm_topup: currency_mismatch'; end if;
  if exists (select 1 from public.payments o where o.bank_credit_id = v_credit.id)
     or exists (select 1 from public.payment_topups x where x.bank_credit_id = v_credit.id) then
    raise exception 'confirm_topup: credit_already_used';
  end if;
  if v_credit.credited_at < v_pay.created_at - interval '1 hour' then raise exception 'confirm_topup: credit_before_request'; end if;

  v_total := coalesce(v_pay.amount_received_minor, 0) + v_credit.amount_minor;
  v_status := case when v_total = v_pay.amount_expected_minor then 'paid'
                   when v_total < v_pay.amount_expected_minor then 'underpaid'
                   else 'overpaid' end;

  insert into public.payment_topups (payment_id, bank_credit_id, amount_minor, confirmed_by)
  values (v_pay.id, v_credit.id, v_credit.amount_minor, v_staff);

  if v_status = 'underpaid' then
    update public.payments set amount_received_minor = v_total, topup_claimed_at = null where id = v_pay.id;
  else
    -- The payment is complete now, so this is when it counts as confirmed: the turnaround starts here.
    update public.payments
       set status = v_status, amount_received_minor = v_total, topup_claimed_at = null, settle_by = null,
           confirmed_by = v_staff, confirmed_at = now()
     where id = v_pay.id;
    if v_pay.ticket_status = 'awaiting_payment' then
      update public.tickets set status = 'in_progress', current_stage = 'paid', assignee_id = coalesce(assignee_id, v_staff) where id = v_pay.ticket_id;
    end if;
  end if;

  insert into public.ticket_events (ticket_id, event_type, actor_type, actor_id, payload, visible_to_customer)
  values (v_pay.ticket_id, case when v_status = 'underpaid' then 'payment_topup_received' else 'payment_confirmed' end, 'staff', v_staff,
          jsonb_build_object('payment_reference', v_pay.reference, 'status', v_status, 'topup_minor', v_credit.amount_minor,
                             'amount_received_minor', v_total, 'amount_expected_minor', v_pay.amount_expected_minor,
                             'shortfall_minor', greatest(v_pay.amount_expected_minor - v_total, 0), 'currency', v_pay.currency), true);
  perform public.audit('staff', v_staff, 'confirm top-up', 'payments', v_pay.id,
                       jsonb_build_object('status', v_status, 'bank_credit_id', v_credit.id, 'topup_minor', v_credit.amount_minor,
                                          'amount_received_minor', v_total, 'amount_expected_minor', v_pay.amount_expected_minor));
  return query select v_status, v_total, v_pay.amount_expected_minor;
end $$;

create or replace function public.staff_ticket_detail(p_reference text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_staff uuid := public.require_operator(); v_role text := public.staff_role(); t record; v_out jsonb;
begin
  select tk.*, s.slug as service_slug, v.id as version_id into t
    from public.tickets tk
    join public.service_versions v on v.id = tk.service_version_id
    join public.services s on s.id = v.service_id
   where tk.reference = p_reference and tk.purged_at is null;
  if not found then raise exception 'workflow: ticket_not_found'; end if;
  if v_role = 'operator' and t.assignee_id is not null and t.assignee_id <> v_staff then raise exception 'workflow: not_your_ticket'; end if;

  v_out := jsonb_build_object(
    'ticket', jsonb_build_object(
      'id', t.id, 'reference', t.reference, 'status', t.status, 'stage', t.current_stage, 'is_test', t.is_test, 'service_slug', t.service_slug,
      'assignee_id', t.assignee_id, 'language', t.language, 'created_at', t.created_at, 'delivered_at', t.delivered_at,
      'purge_due_at', t.purge_due_at, 'revisions_used', t.revisions_used, 'revisions_allowed', public.revisions_allowed(t.id),
      'paid_at', (select max(p.confirmed_at) from public.payments p where p.ticket_id = t.id),
      'version_id', t.version_id),
    'answers', coalesce((select jsonb_object_agg(a.field_key, a.value) from public.ticket_answers a where a.ticket_id = t.id and not a.is_sensitive), '{}'::jsonb),
    'sensitive_fields', coalesce((select jsonb_agg(a.field_key order by a.field_key) from public.ticket_answers a where a.ticket_id = t.id and a.is_sensitive), '[]'::jsonb),
    'documents', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'field_key', d.field_key, 'filename', d.original_filename,
                                                                 'mime', d.mime_type, 'size_bytes', d.size_bytes, 'created_at', d.created_at) order by d.created_at)
                             from public.documents d where d.ticket_id = t.id and d.kind in ('upload', 'deliverable') and d.deleted_at is null), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('type', e.event_type, 'actor', e.actor_type, 'at', e.created_at, 'payload', e.payload) order by e.created_at)
                          from (select * from public.ticket_events x where x.ticket_id = t.id order by x.created_at desc limit 40) e), '[]'::jsonb));
  perform public.audit('staff', v_staff, 'view ticket', 'tickets', t.id, jsonb_build_object('reference', t.reference));
  return v_out;
end $$;

create or replace function public.register_deliverable(
  p_ticket_id uuid, p_storage_path text, p_filename text, p_mime text, p_size_bytes bigint, p_checksum text
)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_staff uuid := public.require_operator(); v_role text := public.staff_role();
  t record; v_id uuid; v_name text := btrim(coalesce(p_filename, ''));
begin
  select tk.id, tk.status, tk.current_stage, tk.assignee_id into t from public.tickets tk where tk.id = p_ticket_id and tk.purged_at is null for update;
  if not found then raise exception 'workflow: ticket_not_found'; end if;
  if v_role = 'operator' and t.assignee_id is not null and t.assignee_id <> v_staff then raise exception 'workflow: not_your_ticket'; end if;
  if not (t.status = 'in_progress' and t.current_stage in ('paid', 'revision')) then raise exception 'workflow: not_in_work'; end if;

  if p_mime is null or p_mime not in ('application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') then
    raise exception 'workflow: type_not_allowed';
  end if;
  if p_size_bytes is null or p_size_bytes < 1 then raise exception 'workflow: empty_file'; end if;
  if p_size_bytes > 15 * 1024 * 1024 then raise exception 'workflow: too_large'; end if;
  if length(v_name) not between 1 and 200 or v_name ~ '[/\\]' then raise exception 'workflow: invalid_filename'; end if;
  if p_checksum is null or p_checksum !~ '^[0-9a-f]{64}$' then raise exception 'workflow: invalid_checksum'; end if;
  if p_storage_path is null or p_storage_path !~ ('^tickets/' || t.id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
    raise exception 'workflow: invalid_path';
  end if;
  if (select count(*) from public.documents d where d.ticket_id = t.id and d.kind = 'deliverable' and d.deleted_at is null) >= 5 then raise exception 'workflow: too_many_files'; end if;
  -- One email carries every deliverable, so together they must fit the email limit (20 MiB, Section 13 and amendment A10).
  if coalesce((select sum(d.size_bytes) from public.documents d where d.ticket_id = t.id and d.kind = 'deliverable' and d.deleted_at is null), 0) + p_size_bytes > 20 * 1024 * 1024 then
    raise exception 'workflow: attachments_too_large';
  end if;

  insert into public.documents (ticket_id, kind, storage_path, original_filename, mime_type, size_bytes, checksum_sha256)
  values (t.id, 'deliverable', p_storage_path, v_name, p_mime, p_size_bytes, p_checksum) returning id into v_id;
  insert into public.ticket_events (ticket_id, event_type, actor_type, actor_id, payload, visible_to_customer)
  values (t.id, 'deliverable_added', 'staff', v_staff, jsonb_build_object('size_bytes', p_size_bytes), false);
  perform public.audit('staff', v_staff, 'add deliverable', 'documents', v_id, jsonb_build_object('size_bytes', p_size_bytes, 'checksum', p_checksum));
  return v_id;
end $$;

create or replace function public.begin_delivery(p_ticket_id uuid)
returns table (out_delivery_id uuid, out_customer_email text, out_language text, out_ticket_reference text, out_grace_days int, out_documents jsonb)
language plpgsql security definer set search_path = '' as $$
declare
  v_staff uuid := public.require_operator(); v_role text := public.staff_role();
  t record; v_docs jsonb; v_delivery uuid;
begin
  select tk.id, tk.reference, tk.status, tk.current_stage, tk.assignee_id, tk.language, tk.customer_id, v.delivery_mode, v.grace_days, c.email, c.email_verified_at into t
    from public.tickets tk
    join public.service_versions v on v.id = tk.service_version_id
    left join public.customers c on c.id = tk.customer_id
   where tk.id = p_ticket_id and tk.purged_at is null
     for update of tk;
  if not found then raise exception 'workflow: ticket_not_found'; end if;
  if v_role = 'operator' and t.assignee_id is not null and t.assignee_id <> v_staff then raise exception 'workflow: not_your_ticket'; end if;
  if not (t.status = 'in_progress' and t.current_stage in ('paid', 'revision')) then raise exception 'workflow: not_in_work'; end if;
  if t.delivery_mode <> 'attachment' then raise exception 'workflow: delivery_mode_not_supported'; end if;
  if t.email is null or t.email_verified_at is null then raise exception 'workflow: no_verified_email'; end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'path', d.storage_path, 'filename', d.original_filename, 'mime', d.mime_type,
                                               'size_bytes', d.size_bytes, 'checksum', d.checksum_sha256) order by d.created_at), '[]'::jsonb)
    into v_docs from public.documents d where d.ticket_id = t.id and d.kind = 'deliverable' and d.deleted_at is null;
  if jsonb_array_length(v_docs) = 0 then raise exception 'workflow: no_deliverable'; end if;

  -- A send that failed or never finished is retried under the same record, so the email provider's idempotency key stays the same.
  select dl.id into v_delivery from public.deliveries dl
   where dl.ticket_id = t.id and dl.status in ('queued', 'failed') order by dl.created_at desc limit 1;
  if v_delivery is null then
    insert into public.deliveries (ticket_id, channel, status) values (t.id, 'email', 'queued') returning id into v_delivery;
  else
    update public.deliveries set status = 'queued' where id = v_delivery;
  end if;
  perform public.audit('staff', v_staff, 'begin delivery', 'tickets', t.id, jsonb_build_object('delivery_id', v_delivery, 'files', jsonb_array_length(v_docs)));
  return query select v_delivery, t.email, t.language, t.reference, t.grace_days, v_docs;
end $$;

create or replace function public.remove_deliverable(p_document_id uuid)
returns text
language plpgsql security definer set search_path = '' as $$
declare v_staff uuid := public.require_operator(); v_role text := public.staff_role(); d record; v_path text;
begin
  select doc.id, doc.storage_path, t.id as ticket_id, t.status, t.current_stage, t.assignee_id into d
    from public.documents doc join public.tickets t on t.id = doc.ticket_id
   where doc.id = p_document_id and doc.kind = 'deliverable' and doc.deleted_at is null and t.purged_at is null
     for update of doc;
  if not found then raise exception 'workflow: document_not_found'; end if;
  if v_role = 'operator' and d.assignee_id is not null and d.assignee_id <> v_staff then raise exception 'workflow: not_your_ticket'; end if;
  if not (d.status = 'in_progress' and d.current_stage in ('paid', 'revision')) then raise exception 'workflow: not_in_work'; end if;
  v_path := d.storage_path;
  update public.documents set storage_path = null, original_filename = null, deleted_at = now() where id = d.id;
  perform public.audit('staff', v_staff, 'remove deliverable', 'documents', d.id, '{}'::jsonb);
  return v_path;
end $$;

create or replace function public.authorize_file_download(p_document_id uuid)
returns table (out_storage_path text, out_filename text, out_mime text)
language plpgsql security definer set search_path = '' as $$
declare v_staff uuid := public.require_operator(); v_role text := public.staff_role(); d record;
begin
  select doc.id, doc.kind, doc.storage_path, doc.original_filename, doc.mime_type, t.assignee_id, t.id as ticket_id into d
    from public.documents doc join public.tickets t on t.id = doc.ticket_id
   where doc.id = p_document_id and doc.deleted_at is null and doc.storage_path is not null and doc.kind in ('upload', 'deliverable') and t.purged_at is null;
  if not found then raise exception 'workflow: document_not_found'; end if;
  if v_role = 'operator' and d.assignee_id is not null and d.assignee_id <> v_staff then raise exception 'workflow: not_your_ticket'; end if;
  perform public.audit('staff', v_staff, 'download file', 'documents', d.id, jsonb_build_object('kind', d.kind));
  return query select d.storage_path, d.original_filename, d.mime_type;
end $$;

create or replace function public.attest_deletion(p_task_id uuid, p_notes text)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_staff uuid := public.require_operator(); v_role text := public.staff_role(); k record; v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
begin
  if v_notes is not null and length(v_notes) > 300 then raise exception 'workflow: invalid_notes'; end if;
  select x.id, x.status, x.assigned_staff_id, x.ticket_id into k from public.deletion_tasks x where x.id = p_task_id for update;
  if not found then raise exception 'workflow: task_not_found'; end if;
  if v_role = 'operator' and k.assigned_staff_id is not null and k.assigned_staff_id <> v_staff then raise exception 'workflow: not_your_ticket'; end if;
  if k.status <> 'open' then raise exception 'workflow: task_closed'; end if;
  update public.deletion_tasks set status = 'done', attested_at = now(), notes = v_notes where id = k.id;
  perform public.audit('staff', v_staff, 'attest deletion', 'deletion_tasks', k.id, jsonb_build_object('ticket_id', k.ticket_id));
end $$;

create or replace function public.staff_work_queue()
returns table (ticket_reference text, is_test boolean, status text, stage text, service_slug text, assignee_id uuid, assignee_name text,
               created_at timestamptz, paid_at timestamptz, delivered_at timestamptz, purge_due_at timestamptz,
               revisions_used int, revisions_allowed int, uploads int, deliverables int)
language plpgsql stable security definer set search_path = '' as $$
declare v_staff uuid := public.require_operator(); v_role text := public.staff_role();
begin
  return query
    select t.reference, t.is_test, t.status, t.current_stage, s.slug, t.assignee_id, coalesce(u.full_name, u.email),
           t.created_at, (select max(p.confirmed_at) from public.payments p where p.ticket_id = t.id), t.delivered_at, t.purge_due_at,
           t.revisions_used, public.revisions_allowed(t.id),
           (select count(*)::int from public.documents d where d.ticket_id = t.id and d.kind = 'upload' and d.deleted_at is null),
           (select count(*)::int from public.documents d where d.ticket_id = t.id and d.kind = 'deliverable' and d.deleted_at is null)
      from public.tickets t
      join public.service_versions v on v.id = t.service_version_id
      join public.services s on s.id = v.service_id
      left join public.staff_users u on u.id = t.assignee_id
     where t.status in ('in_progress', 'delivered') and t.purged_at is null
       and (v_role = 'admin' or t.assignee_id is null or t.assignee_id = v_staff)
     order by (t.status = 'in_progress') desc, coalesce(t.delivered_at, t.created_at) asc
     limit 200;
end $$;

create or replace function public.staff_payment_queue()
returns table (payment_id uuid, payment_reference text, ticket_reference text, is_test boolean, status text, currency text,
               amount_expected_minor bigint, amount_claimed_minor bigint, sender_name text, claimed_paid_at timestamptz,
               created_at timestamptz, expires_at timestamptz, assignee_id uuid,
               amount_received_minor bigint, settle_by timestamptz, topup_claimed_at timestamptz, refund_status text, settle_passed boolean,
               claim_overdue boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_cashier();
  return query
    select p.id, p.reference, t.reference, t.is_test, p.status, p.currency, p.amount_expected_minor, p.amount_claimed_minor,
           p.sender_name, p.claimed_paid_at, p.created_at, p.expires_at, t.assignee_id,
           p.amount_received_minor, p.settle_by, p.topup_claimed_at,
           (select r.status from public.refunds r where r.payment_id = p.id and r.status in ('requested', 'approved') limit 1),
           (p.settle_by is not null and p.settle_by < now()),
           (p.status = 'awaiting_confirmation' and p.expires_at is not null and p.expires_at < now())
      from public.payments p join public.tickets t on t.id = p.ticket_id
     where p.status in ('pending', 'awaiting_confirmation', 'underpaid', 'expired') and t.purged_at is null
     order by (p.status = 'awaiting_confirmation') desc, (p.topup_claimed_at is not null) desc, coalesce(p.claimed_paid_at, p.created_at) asc
     limit 200;
end $$;

-- ---------------------------------------------------------------------------
-- 3. The admin's team functions, with roles only
-- ---------------------------------------------------------------------------
drop function if exists public.team_parse_access(jsonb);
drop function if exists public.staff_my_access();
drop function if exists public.team_release_work(uuid, smallint);

-- Reads a list of roles from the browser, for example ["operator", "reviewer"], and refuses anything else. Duplicates are
-- tolerated and removed by the callers.
create or replace function public.team_parse_access(p_access jsonb)
returns table (out_role text)
language plpgsql stable set search_path = '' as $$
declare e jsonb; r text;
begin
  if p_access is null or jsonb_typeof(p_access) <> 'array' or jsonb_array_length(p_access) > 4 then raise exception 'team: invalid_access'; end if;
  for e in select * from jsonb_array_elements(p_access) loop
    if jsonb_typeof(e) <> 'string' then raise exception 'team: invalid_access'; end if;
    r := e #>> '{}';
    if r not in ('operator', 'reviewer') then raise exception 'team: invalid_access'; end if;
    out_role := r;
    return next;
  end loop;
end $$;
revoke all on function public.team_parse_access(jsonb) from public, anon, authenticated;

-- Everyone on the team, with what each person may do.
create or replace function public.staff_team()
returns table (out_staff_id uuid, out_email text, out_full_name text, out_is_admin boolean, out_active boolean, out_has_signed_in boolean,
               out_languages text[], out_access jsonb, out_welcome_sent_at timestamptz, out_welcome_error text, out_created_at timestamptz, out_is_self boolean)
language plpgsql stable security definer set search_path = '' as $$
declare v uuid := public.require_team_admin();
begin
  return query
    select s.id, s.email, s.full_name, s.role = 'admin', s.active, s.auth_user_id is not null, s.languages,
           coalesce((select jsonb_agg(a.role order by a.role) from public.staff_assignments a where a.staff_id = s.id), '[]'::jsonb),
           s.welcome_sent_at, s.welcome_error, s.created_at, s.id = v
      from public.staff_users s
     order by (s.role = 'admin') desc, s.active desc, lower(coalesce(s.full_name, s.email));
end $$;
revoke all on function public.staff_team() from public, anon;
grant execute on function public.staff_team() to authenticated;

-- Register a new staff member. The server sends the welcome email afterwards and records the result with staff_note_welcome.
create or replace function public.staff_register(p_email text, p_full_name text, p_is_admin boolean, p_access jsonb, p_languages text[])
returns table (out_staff_id uuid, out_email text, out_full_name text, out_is_admin boolean, out_access jsonb, out_languages text[])
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := public.require_team_admin();
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_name text := btrim(regexp_replace(coalesce(p_full_name, ''), '\s+', ' ', 'g'));
  v_langs text[] := public.team_clean_languages(p_languages);
  v_id uuid; v_access jsonb;
begin
  if length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'staff_register: invalid_email'; end if;
  if length(v_name) not between 2 and 100 then raise exception 'staff_register: invalid_name'; end if;
  if coalesce(p_is_admin, false) then
    if p_access is not null and jsonb_typeof(p_access) = 'array' and jsonb_array_length(p_access) > 0 then raise exception 'staff_register: admin_has_all_access'; end if;
  elsif (select count(*) from public.team_parse_access(p_access)) = 0 then
    raise exception 'staff_register: needs_access';
  end if;
  if exists (select 1 from public.staff_users s where s.email = v_email) then raise exception 'staff_register: already_registered'; end if;
  -- Staff and customers are separate accounts (Section 5). An address that already has a customer profile cannot be staff.
  if exists (select 1 from public.customers c where lower(c.email) = v_email) then raise exception 'staff_register: email_is_customer'; end if;

  insert into public.staff_users (email, full_name, role, languages, invited_by, active)
  values (v_email, v_name, case when coalesce(p_is_admin, false) then 'admin' else 'reviewer' end, v_langs, v_admin, true)
  returning id into v_id;
  if not coalesce(p_is_admin, false) then
    insert into public.staff_assignments (staff_id, role, assigned_by)
    select distinct v_id, x.out_role, v_admin from public.team_parse_access(p_access) x;
  end if;

  v_access := coalesce((select jsonb_agg(a.role order by a.role) from public.staff_assignments a where a.staff_id = v_id), '[]'::jsonb);
  perform public.audit('staff', v_admin, 'register staff', 'staff_users', v_id, jsonb_build_object('admin', coalesce(p_is_admin, false), 'access', v_access));
  return query select v_id, v_email, v_name, coalesce(p_is_admin, false), v_access, v_langs;
end $$;
revoke all on function public.staff_register(text, text, boolean, jsonb, text[]) from public, anon;
grant execute on function public.staff_register(text, text, boolean, jsonb, text[]) to authenticated;

-- Hands a person's open work back, so that it is not left with someone who can no longer do it. A request that is paid and
-- in progress, or delivered and waiting for the customer, has its assignee cleared (an admin always sees it, and so does
-- any operator). A deletion task for such a request is released the same way.
create or replace function public.team_release_work(p_staff_id uuid)
returns int language plpgsql security definer set search_path = '' as $$
declare v_ids uuid[];
begin
  with released as (
    update public.tickets t set assignee_id = null
     where t.assignee_id = p_staff_id and t.status in ('in_progress', 'delivered') and t.purged_at is null
    returning t.id)
  select coalesce(array_agg(id), array[]::uuid[]) into v_ids from released;
  update public.deletion_tasks k set assigned_staff_id = null
   where k.assigned_staff_id = p_staff_id and k.status = 'open' and k.ticket_id = any (v_ids);
  return cardinality(v_ids);
end $$;
revoke all on function public.team_release_work(uuid) from public, anon, authenticated;

-- Change a person's name, languages and access. An admin cannot change their own record (so that nobody locks themselves
-- out by mistake). The caller is always an active admin other than the person changed, so an admin always remains.
create or replace function public.staff_update_access(p_staff_id uuid, p_full_name text, p_is_admin boolean, p_access jsonb, p_languages text[])
returns table (out_staff_id uuid, out_email text, out_full_name text, out_is_admin boolean, out_access jsonb, out_languages text[], out_access_changed boolean, out_released int)
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := public.require_team_admin();
  v_name text := btrim(regexp_replace(coalesce(p_full_name, ''), '\s+', ' ', 'g'));
  v_langs text[] := public.team_clean_languages(p_languages);
  s record; v_was_admin boolean; v_now_admin boolean := coalesce(p_is_admin, false);
  v_before jsonb; v_after jsonb; v_released int := 0;
begin
  if p_staff_id = v_admin then raise exception 'staff_update: cannot_change_self'; end if;
  select u.id, u.email, u.role, u.active into s from public.staff_users u where u.id = p_staff_id for update;
  if not found then raise exception 'staff_update: not_found'; end if;
  if length(v_name) not between 2 and 100 then raise exception 'staff_update: invalid_name'; end if;
  v_was_admin := s.role = 'admin';
  if v_now_admin then
    if p_access is not null and jsonb_typeof(p_access) = 'array' and jsonb_array_length(p_access) > 0 then raise exception 'staff_update: admin_has_all_access'; end if;
  elsif (select count(*) from public.team_parse_access(p_access)) = 0 then
    raise exception 'staff_update: needs_access';
  end if;

  v_before := coalesce((select jsonb_agg(a.role order by a.role) from public.staff_assignments a where a.staff_id = s.id), '[]'::jsonb);

  if v_now_admin then
    delete from public.staff_assignments where staff_id = s.id;
    update public.staff_users set role = 'admin' where id = s.id;
  else
    -- Someone who holds no operator role can work on nothing, so all of their open work goes back.
    if not exists (select 1 from public.team_parse_access(p_access) x where x.out_role = 'operator') then
      v_released := public.team_release_work(s.id);
    end if;
    if v_was_admin then update public.staff_users set role = 'reviewer' where id = s.id; end if;
    delete from public.staff_assignments a
     where a.staff_id = s.id and not exists (select 1 from public.team_parse_access(p_access) x where x.out_role = a.role);
    insert into public.staff_assignments (staff_id, role, assigned_by)
    select distinct s.id, x.out_role, v_admin from public.team_parse_access(p_access) x
    on conflict do nothing;
  end if;
  update public.staff_users set full_name = v_name, languages = v_langs where id = s.id;

  v_after := coalesce((select jsonb_agg(a.role order by a.role) from public.staff_assignments a where a.staff_id = s.id), '[]'::jsonb);
  perform public.audit('staff', v_admin, 'update staff access', 'staff_users', s.id,
    jsonb_build_object('was_admin', v_was_admin, 'is_admin', v_now_admin, 'before', v_before, 'after', v_after, 'released_requests', v_released));
  return query select s.id, s.email, v_name, v_now_admin, v_after, v_langs, (v_before is distinct from v_after or v_was_admin <> v_now_admin), v_released;
end $$;
revoke all on function public.staff_update_access(uuid, text, boolean, jsonb, text[]) from public, anon;
grant execute on function public.staff_update_access(uuid, text, boolean, jsonb, text[]) to authenticated;

-- Deactivate or reactivate a person. Deactivating signs them out at once (their live session is ended), takes away
-- every database right they had, and hands back their open work.
create or replace function public.staff_set_active(p_staff_id uuid, p_active boolean)
returns table (out_staff_id uuid, out_email text, out_full_name text, out_active boolean, out_released int)
language plpgsql security definer set search_path = '' as $$
declare v_admin uuid := public.require_team_admin(); s record; v_released int := 0;
begin
  if p_active is null then raise exception 'staff_set_active: invalid_request'; end if;
  if p_staff_id = v_admin then raise exception 'staff_set_active: cannot_change_self'; end if;
  select u.id, u.email, u.full_name, u.role, u.active into s from public.staff_users u where u.id = p_staff_id for update;
  if not found then raise exception 'staff_set_active: not_found'; end if;
  update public.staff_users set active = p_active where id = s.id;
  if not p_active then
    v_released := public.team_release_work(s.id);
    delete from public.staff_sessions where staff_id = s.id;
  end if;
  perform public.audit('staff', v_admin, case when p_active then 'reactivate staff' else 'deactivate staff' end, 'staff_users', s.id,
                       jsonb_build_object('released_requests', v_released));
  return query select s.id, s.email, s.full_name, p_active, v_released;
end $$;
revoke all on function public.staff_set_active(uuid, boolean) from public, anon;
grant execute on function public.staff_set_active(uuid, boolean) to authenticated;

-- What the signed-in staff member holds, for their own home screen. An admin holds everything and has no rows.
create or replace function public.staff_my_access()
returns table (out_role text)
language plpgsql stable security definer set search_path = '' as $$
declare v uuid := public.staff_id();
begin
  if v is null then raise exception 'team: not_allowed'; end if;
  return query select a.role from public.staff_assignments a where a.staff_id = v order by a.role;
end $$;
revoke all on function public.staff_my_access() from public, anon;
grant execute on function public.staff_my_access() to authenticated;

-- The door lock itself goes. Nothing calls these any more.
drop function if exists public.staff_serves_door(smallint);
drop function if exists public.ticket_door(uuid);

-- ---------------------------------------------------------------------------
-- 4. services.door is dropped
-- ---------------------------------------------------------------------------
-- available_services listed the column, and a view cannot lose a column by being replaced, so the four views that depend on
-- it are dropped (no CASCADE: if something unknown depends on them this stops and rolls back) and made again, with the
-- same definitions apart from the column, and the same grants. current_prices_all does not depend on them.
drop view if exists public.published_service_translations;
drop view if exists public.current_prices;
drop view if exists public.published_service_versions;
drop view if exists public.available_services;

alter table public.services drop column if exists door;

create view public.available_services with (security_invoker = false) as
select s.id, s.slug, s.service_class, s.official_url, s.current_version_id,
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
select p.*
  from public.current_prices_all p
  join public.available_services a on a.id = p.service_id;

-- Supabase gives anon and authenticated every privilege on a new public object by default, and revoking from "public" does not
-- take those away, so they are revoked by name before the one grant that is wanted.
revoke all on public.available_services, public.published_service_versions,
              public.published_service_translations, public.current_prices from public, anon, authenticated;
grant select on public.available_services, public.published_service_versions,
                public.published_service_translations, public.current_prices to anon, authenticated;

insert into public.applied_migrations (filename) values ('20261220000100_remove_door_model.sql')
on conflict (filename) do nothing;

commit;
