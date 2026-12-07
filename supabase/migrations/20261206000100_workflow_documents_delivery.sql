-- Phase 3, workflow, documents and delivery (patch 0010): what happens after a payment is confirmed.
-- The customer uploads the files the form asks for. An operator reads the answers, prepares the deliverable in Word on a
-- work PC, uploads it, and sends it. The files are emailed to the customer. The customer may ask for revisions (the number
-- included in the price) and then confirms they have saved their files, which starts the deletion buffer. Specification
-- Sections 8, 10 and 11. Every state change is a function that checks the caller, locks the rows and writes the event and
-- the audit row in the same transaction. Safe to run twice. Wrapped in a transaction.
begin;

-- ---------------------------------------------------------------------------
-- Columns and settings
-- ---------------------------------------------------------------------------
alter table public.tickets add column if not exists delivered_at timestamptz;
alter table public.tickets add column if not exists revisions_used int not null default 0 check (revisions_used >= 0);
alter table public.documents add column if not exists field_key text;

insert into public.app_settings (key, value, description) values
  ('delivery_confirm_buffer_hours', '24', 'Hours between a customer confirming they saved their files and their deletion.')
on conflict (key) do nothing;

-- Files live in a private bucket. No storage policy is created on purpose: with none, only the server layer (the service
-- role) can read or write, and every download goes through an access-checked server route (Section 12).
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit)
    values ('ticket-files', 'ticket-files', false, 20 * 1024 * 1024)
    on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Internal helpers (never callable from outside)
-- ---------------------------------------------------------------------------
create or replace function public.require_operator()
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare v uuid := public.staff_id();
begin
  if v is null or public.staff_role() not in ('admin', 'operator') then raise exception 'workflow: not_allowed'; end if;
  return v;
end $$;
revoke all on function public.require_operator() from public, anon, authenticated;

-- Revisions the customer may use: the number in the price plus any extra they bought on the form.
create or replace function public.revisions_allowed(p_ticket_id uuid)
returns int language sql stable security definer set search_path = '' as $$
  select coalesce((v.pricing_rules ->> 'includedRevisions')::int,
                  (select (s.value #>> '{}')::int from public.app_settings s where s.key = 'included_revisions_default'), 2)
         + coalesce((select case when jsonb_typeof(a.value) = 'number' then floor((a.value)::numeric)::int else 0 end
                       from public.ticket_answers a where a.ticket_id = t.id and a.field_key = 'extra_revisions'), 0)
    from public.tickets t join public.service_versions v on v.id = t.service_version_id
   where t.id = p_ticket_id
$$;
revoke all on function public.revisions_allowed(uuid) from public, anon, authenticated;
-- The server layer reads it to show a customer how many revisions they have left.
grant execute on function public.revisions_allowed(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Customer: uploads. Called by the server layer with the customer id from the verified session.
-- The limits come from the file question in the ticket's pinned form definition, so a service change cannot alter them.
-- ---------------------------------------------------------------------------
create or replace function public.register_upload(
  p_customer_id uuid, p_ticket_reference text, p_field_key text, p_storage_path text,
  p_filename text, p_mime text, p_size_bytes bigint, p_checksum text
)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  t record; v_field jsonb; v_max_files int; v_max_bytes bigint; v_id uuid;
  v_name text := btrim(coalesce(p_filename, ''));
begin
  if p_customer_id is null then raise exception 'register_upload: customer_not_found'; end if;
  select tk.id, tk.status, tk.current_stage, v.form_schema into t
    from public.tickets tk join public.service_versions v on v.id = tk.service_version_id
   where tk.reference = p_ticket_reference and tk.customer_id = p_customer_id and tk.purged_at is null
     for update of tk;
  if not found then raise exception 'register_upload: ticket_not_found'; end if;
  if not (t.status = 'awaiting_payment' or (t.status = 'in_progress' and t.current_stage in ('paid', 'revision'))) then
    raise exception 'register_upload: uploads_closed';
  end if;

  v_field := jsonb_path_query_first(t.form_schema, '$.sections[*].fields[*] ? (@.key == $k && @.type == "file")',
                                    jsonb_build_object('k', coalesce(p_field_key, '')));
  if v_field is null then raise exception 'register_upload: unknown_field'; end if;
  if p_mime is null or not coalesce(v_field -> 'accept', '[]'::jsonb) ? p_mime then raise exception 'register_upload: type_not_allowed'; end if;
  v_max_bytes := coalesce((v_field ->> 'maxBytes')::bigint, 5242880);
  v_max_files := coalesce((v_field ->> 'maxFiles')::int, 1);
  if p_size_bytes is null or p_size_bytes < 1 then raise exception 'register_upload: empty_file'; end if;
  if p_size_bytes > v_max_bytes then raise exception 'register_upload: too_large'; end if;
  if length(v_name) not between 1 and 200 or v_name ~ '[/\\]' then raise exception 'register_upload: invalid_filename'; end if;
  if p_checksum is null or p_checksum !~ '^[0-9a-f]{64}$' then raise exception 'register_upload: invalid_checksum'; end if;
  if p_storage_path is null or p_storage_path !~ ('^tickets/' || t.id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
    raise exception 'register_upload: invalid_path';
  end if;
  if (select count(*) from public.documents d where d.ticket_id = t.id and d.kind = 'upload' and d.field_key = p_field_key and d.deleted_at is null) >= v_max_files then
    raise exception 'register_upload: too_many_files';
  end if;
  if (select count(*) from public.documents d where d.ticket_id = t.id and d.kind = 'upload' and d.deleted_at is null) >= 12 then
    raise exception 'register_upload: too_many_files';
  end if;

  insert into public.documents (ticket_id, kind, field_key, storage_path, original_filename, mime_type, size_bytes, checksum_sha256)
  values (t.id, 'upload', p_field_key, p_storage_path, v_name, p_mime, p_size_bytes, p_checksum)
  returning id into v_id;
  insert into public.ticket_events (ticket_id, event_type, actor_type, actor_id, payload, visible_to_customer)
  values (t.id, 'upload_added', 'customer', p_customer_id, jsonb_build_object('field_key', p_field_key, 'size_bytes', p_size_bytes), true);
  perform public.audit('customer', p_customer_id, 'upload file', 'documents', v_id, jsonb_build_object('field_key', p_field_key, 'size_bytes', p_size_bytes));
  return v_id;
end $$;
revoke all on function public.register_upload(uuid, text, text, text, text, text, bigint, text) from public, anon, authenticated;
grant execute on function public.register_upload(uuid, text, text, text, text, text, bigint, text) to service_role;

-- Removes a customer's own upload before work is delivered. Returns the storage path so the server can delete the file.
create or replace function public.remove_upload(p_customer_id uuid, p_document_id uuid)
returns text
language plpgsql security definer set search_path = '' as $$
declare d record; v_path text;
begin
  if p_customer_id is null then raise exception 'remove_upload: customer_not_found'; end if;
  select doc.id, doc.storage_path, doc.field_key, t.id as ticket_id, t.status, t.current_stage into d
    from public.documents doc join public.tickets t on t.id = doc.ticket_id
   where doc.id = p_document_id and doc.kind = 'upload' and doc.deleted_at is null
     and t.customer_id = p_customer_id and t.purged_at is null
     for update of doc;
  if not found then raise exception 'remove_upload: document_not_found'; end if;
  if not (d.status = 'awaiting_payment' or (d.status = 'in_progress' and d.current_stage in ('paid', 'revision'))) then
    raise exception 'remove_upload: uploads_closed';
  end if;
  v_path := d.storage_path;
  update public.documents set storage_path = null, original_filename = null, deleted_at = now() where id = d.id;
  insert into public.ticket_events (ticket_id, event_type, actor_type, actor_id, payload, visible_to_customer)
  values (d.ticket_id, 'upload_removed', 'customer', p_customer_id, jsonb_build_object('field_key', d.field_key), true);
  perform public.audit('customer', p_customer_id, 'remove upload', 'documents', d.id, jsonb_build_object('field_key', d.field_key));
  return v_path;
end $$;
revoke all on function public.remove_upload(uuid, uuid) from public, anon, authenticated;
grant execute on function public.remove_upload(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Staff reads. Check the role themselves (an operator sees tickets assigned to them or to nobody; an admin sees all).
-- ---------------------------------------------------------------------------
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
revoke all on function public.staff_work_queue() from public, anon;
grant execute on function public.staff_work_queue() to authenticated;

-- One ticket for the person doing the work: the plain answers, which sensitive fields exist (their values are read only
-- through the logged function), the files, and the timeline. Viewing is audited.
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
revoke all on function public.staff_ticket_detail(text) from public, anon;
grant execute on function public.staff_ticket_detail(text) to authenticated;

-- ---------------------------------------------------------------------------
-- Staff: deliverables
-- ---------------------------------------------------------------------------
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
revoke all on function public.register_deliverable(uuid, text, text, text, bigint, text) from public, anon;
grant execute on function public.register_deliverable(uuid, text, text, text, bigint, text) to authenticated;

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
revoke all on function public.remove_deliverable(uuid) from public, anon;
grant execute on function public.remove_deliverable(uuid) to authenticated;

-- Audits a staff download of a customer's file. The server route calls it before it returns the bytes, and returns the
-- stored path and name only when it succeeds, so there is no download without an audit row.
create or replace function public.authorize_file_download(p_document_id uuid)
returns table (out_storage_path text, out_filename text, out_mime text)
language plpgsql security definer set search_path = '' as $$
declare v_staff uuid := public.require_operator(); v_role text := public.staff_role(); d record;
begin
  select doc.id, doc.kind, doc.storage_path, doc.original_filename, doc.mime_type, t.assignee_id into d
    from public.documents doc join public.tickets t on t.id = doc.ticket_id
   where doc.id = p_document_id and doc.deleted_at is null and doc.storage_path is not null and doc.kind in ('upload', 'deliverable') and t.purged_at is null;
  if not found then raise exception 'workflow: document_not_found'; end if;
  if v_role = 'operator' and d.assignee_id is not null and d.assignee_id <> v_staff then raise exception 'workflow: not_your_ticket'; end if;
  perform public.audit('staff', v_staff, 'download file', 'documents', d.id, jsonb_build_object('kind', d.kind));
  return query select d.storage_path, d.original_filename, d.mime_type;
end $$;
revoke all on function public.authorize_file_download(uuid) from public, anon;
grant execute on function public.authorize_file_download(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Staff: delivery. begin_delivery is called by the staff member, the server sends the email, then finish_delivery
-- records the result. finish_delivery is for the server layer only, so a ticket is never marked delivered by anything
-- except a recorded send.
-- ---------------------------------------------------------------------------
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
revoke all on function public.begin_delivery(uuid) from public, anon;
grant execute on function public.begin_delivery(uuid) to authenticated;

create or replace function public.finish_delivery(p_delivery_id uuid, p_staff_id uuid, p_ok boolean, p_provider_message_id text, p_error text)
returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  dl record; v_due timestamptz; v_days jsonb; v_first int; v_second int; v_when timestamptz; v_kind text;
begin
  select d.id, d.status, d.ticket_id, t.status as ticket_status, t.current_stage, t.assignee_id, v.grace_days into dl
    from public.deliveries d
    join public.tickets t on t.id = d.ticket_id
    join public.service_versions v on v.id = t.service_version_id
   where d.id = p_delivery_id
     for update of d, t;
  if not found then raise exception 'workflow: delivery_not_found'; end if;
  if dl.status not in ('queued', 'failed') then raise exception 'workflow: delivery_not_open'; end if;

  if not coalesce(p_ok, false) then
    update public.deliveries set status = 'failed', attempts = attempts + 1, last_error = left(coalesce(p_error, 'unknown'), 100) where id = dl.id;
    insert into public.ticket_events (ticket_id, event_type, actor_type, actor_id, payload, visible_to_customer)
    values (dl.ticket_id, 'delivery_failed', 'staff', p_staff_id, jsonb_build_object('error', left(coalesce(p_error, 'unknown'), 100)), false);
    perform public.audit('staff', p_staff_id, 'delivery failed', 'deliveries', dl.id, jsonb_build_object('error', left(coalesce(p_error, 'unknown'), 100)));
    return null;
  end if;

  if not (dl.ticket_status = 'in_progress' and dl.current_stage in ('paid', 'revision')) then raise exception 'workflow: not_in_work'; end if;
  v_due := now() + make_interval(days => dl.grace_days);
  update public.deliveries set status = 'sent', attempts = attempts + 1, provider_message_id = left(p_provider_message_id, 200), sent_at = now(), last_error = null where id = dl.id;
  update public.tickets set status = 'delivered', current_stage = 'delivered', delivered_at = now(), purge_due_at = v_due where id = dl.ticket_id;

  -- The grace period starts now. Two reminders before deletion, and a notice after it (Section 11); sending them is the job of patch 0011.
  select coalesce((select s.value from public.app_settings s where s.key = 'deletion_reminder_days_before'), '[3, 1]'::jsonb) into v_days;
  v_first := coalesce((v_days ->> 0)::int, 3);
  v_second := coalesce((v_days ->> 1)::int, 1);
  for v_when, v_kind in
    select v_due - make_interval(days => v_first), 'deletion_warning_1'
    union all select v_due - make_interval(days => v_second), 'deletion_warning_2'
    union all select v_due, 'post_deletion_notice'
  loop
    insert into public.reminders (ticket_id, kind, scheduled_for, status)
    values (dl.ticket_id, v_kind, v_when, case when v_when <= now() then 'skipped' else 'scheduled' end)
    on conflict (ticket_id, kind) do update
      set scheduled_for = excluded.scheduled_for, status = excluded.status, sent_at = null;
  end loop;

  -- The staff working copies must be cleared too (Section 11): a task for the assigned staff member, due with the deletion.
  insert into public.deletion_tasks (ticket_id, assigned_staff_id, due_at, status)
  values (dl.ticket_id, dl.assignee_id, v_due, 'open')
  on conflict (ticket_id) do update set due_at = excluded.due_at, assigned_staff_id = excluded.assigned_staff_id, status = 'open', attested_at = null;

  insert into public.ticket_events (ticket_id, event_type, actor_type, actor_id, payload, visible_to_customer)
  values (dl.ticket_id, 'delivered', 'staff', p_staff_id, jsonb_build_object('delivery_id', dl.id, 'purge_due_at', v_due, 'grace_days', dl.grace_days), true);
  perform public.audit('staff', p_staff_id, 'finish delivery', 'deliveries', dl.id, jsonb_build_object('purge_due_at', v_due));
  return v_due;
end $$;
revoke all on function public.finish_delivery(uuid, uuid, boolean, text, text) from public, anon, authenticated;
grant execute on function public.finish_delivery(uuid, uuid, boolean, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- Customer: revision and confirmation. Called by the server layer with the customer id from the verified session.
-- ---------------------------------------------------------------------------
create or replace function public.request_revision(p_customer_id uuid, p_ticket_reference text, p_note text)
returns int
language plpgsql security definer set search_path = '' as $$
declare t record; v_note text := btrim(coalesce(p_note, '')); v_allowed int;
begin
  if p_customer_id is null then raise exception 'request_revision: customer_not_found'; end if;
  if length(v_note) not between 5 and 2000 then raise exception 'request_revision: invalid_note'; end if;
  select tk.id, tk.status, tk.revisions_used into t from public.tickets tk
   where tk.reference = p_ticket_reference and tk.customer_id = p_customer_id and tk.purged_at is null for update;
  if not found then raise exception 'request_revision: ticket_not_found'; end if;
  if t.status <> 'delivered' then raise exception 'request_revision: not_delivered'; end if;
  v_allowed := public.revisions_allowed(t.id);
  if t.revisions_used >= v_allowed then raise exception 'request_revision: revisions_used_up'; end if;

  -- Work is back with the operator, so the deletion clock stops until the next delivery.
  update public.tickets set status = 'in_progress', current_stage = 'revision', revisions_used = t.revisions_used + 1, purge_due_at = null where id = t.id;
  update public.reminders set status = 'skipped' where ticket_id = t.id and status = 'scheduled';
  insert into public.ticket_events (ticket_id, event_type, actor_type, actor_id, payload, visible_to_customer)
  values (t.id, 'revision_requested', 'customer', p_customer_id, jsonb_build_object('number', t.revisions_used + 1, 'note', v_note), true);
  perform public.audit('customer', p_customer_id, 'request revision', 'tickets', t.id, jsonb_build_object('number', t.revisions_used + 1));
  return v_allowed - (t.revisions_used + 1);
end $$;
revoke all on function public.request_revision(uuid, text, text) from public, anon, authenticated;
grant execute on function public.request_revision(uuid, text, text) to service_role;

create or replace function public.confirm_delivery(p_customer_id uuid, p_ticket_reference text)
returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare t record; v_hours int; v_due timestamptz;
begin
  if p_customer_id is null then raise exception 'confirm_delivery: customer_not_found'; end if;
  select tk.id, tk.status, tk.purge_due_at into t from public.tickets tk
   where tk.reference = p_ticket_reference and tk.customer_id = p_customer_id and tk.purged_at is null for update;
  if not found then raise exception 'confirm_delivery: ticket_not_found'; end if;
  if t.status <> 'delivered' then raise exception 'confirm_delivery: not_delivered'; end if;

  v_hours := coalesce((select (s.value #>> '{}')::int from public.app_settings s where s.key = 'delivery_confirm_buffer_hours'), 24);
  -- Confirming can only bring deletion forward, never push it back.
  v_due := least(coalesce(t.purge_due_at, now() + make_interval(hours => v_hours)), now() + make_interval(hours => v_hours));
  update public.tickets set status = 'completed', current_stage = 'completed', completed_at = now(), close_reason = 'customer_confirmed', purge_due_at = v_due where id = t.id;
  update public.reminders set status = 'skipped' where ticket_id = t.id and status = 'scheduled' and kind in ('deletion_warning_1', 'deletion_warning_2');
  update public.reminders set scheduled_for = v_due where ticket_id = t.id and kind = 'post_deletion_notice';
  update public.deletion_tasks set due_at = least(due_at, v_due) where ticket_id = t.id and status = 'open';
  insert into public.ticket_events (ticket_id, event_type, actor_type, actor_id, payload, visible_to_customer)
  values (t.id, 'delivery_confirmed', 'customer', p_customer_id, jsonb_build_object('purge_due_at', v_due), true);
  perform public.audit('customer', p_customer_id, 'confirm delivery', 'tickets', t.id, jsonb_build_object('purge_due_at', v_due));
  return v_due;
end $$;
revoke all on function public.confirm_delivery(uuid, text) from public, anon, authenticated;
grant execute on function public.confirm_delivery(uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- Staff: deletion tasks (Section 11). The platform makes the task; the staff member clears their working copies and attests.
-- ---------------------------------------------------------------------------
create or replace function public.staff_deletion_tasks()
returns table (task_id uuid, ticket_reference text, is_test boolean, due_at timestamptz, assigned_staff_id uuid, assigned_name text, overdue boolean)
language plpgsql stable security definer set search_path = '' as $$
declare v_staff uuid := public.require_operator(); v_role text := public.staff_role();
begin
  return query
    select k.id, t.reference, t.is_test, k.due_at, k.assigned_staff_id, coalesce(u.full_name, u.email), k.due_at < now()
      from public.deletion_tasks k
      join public.tickets t on t.id = k.ticket_id
      left join public.staff_users u on u.id = k.assigned_staff_id
     where k.status = 'open' and (v_role = 'admin' or k.assigned_staff_id is null or k.assigned_staff_id = v_staff)
     order by k.due_at asc limit 200;
end $$;
revoke all on function public.staff_deletion_tasks() from public, anon;
grant execute on function public.staff_deletion_tasks() to authenticated;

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
revoke all on function public.attest_deletion(uuid, text) from public, anon;
grant execute on function public.attest_deletion(uuid, text) to authenticated;

insert into public.applied_migrations (filename) values ('20261206000100_workflow_documents_delivery.sql')
on conflict (filename) do nothing;

commit;
