-- Phase 3, scheduled jobs (patch 0012): everything that must happen with the passing of time.
-- Unpaid and unsettled requests expire, tickets that wait too long on the customer close, the files and personal data of
-- every ended ticket are purged, deletion warnings and the after-deletion notice are sent, files left behind by a failed
-- step are cleaned up, and every run is logged so that a stopped schedule can be noticed.
--
-- The application's job runner (src/lib/jobs) calls these functions with the service role. Each one does a small batch,
-- locks the rows it changes with SKIP LOCKED so that two overlapping runs never touch the same row, re-checks the state
-- inside the lock, and writes the event and the audit row in the same transaction. Nothing here is callable by a customer
-- or by staff. Safe to run twice. Wrapped in a transaction.
begin;

-- ---------------------------------------------------------------------------
-- Settings, columns, the run log
-- ---------------------------------------------------------------------------
insert into public.app_settings (key, value, description) values
  ('unpaid_purge_hours', '24', 'Hours an expired unpaid or unsettled request is kept, so that an operator can still reopen it, before its personal data is purged (1 to 72).')
on conflict (key) do nothing;

alter table public.reminders add column if not exists attempts int not null default 0 check (attempts >= 0);
alter table public.reminders add column if not exists last_error text;
alter table public.reminders add column if not exists last_attempt_at timestamptz;

-- One row per finished run of a scheduled job. Holds counts only, never a name, address or reference.
create table if not exists public.job_runs (
  id          bigint generated always as identity primary key,
  job         text not null check (job in ('hourly', 'daily')),
  started_at  timestamptz not null,
  finished_at timestamptz not null default now(),
  ok          boolean not null,
  summary     jsonb not null default '{}'::jsonb
);
create index if not exists job_runs_job_time_idx on public.job_runs (job, finished_at desc);
alter table public.job_runs enable row level security;
revoke all on public.job_runs from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- A request that ended with money in the business record can no longer take part in a settlement.
-- The jobs below close the ticket of an unsettled underpayment but leave the payment as underpaid, so that the amount
-- received stays in the minimal business record. These two guards stop that closed request from being settled afterwards
-- (a late top-up claim, a top-up confirmation, or a refund request) in the short time before its data is purged.
-- ---------------------------------------------------------------------------
create or replace function public.payments_closed_ticket_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.status = 'underpaid'
     and (new.status is distinct from old.status
          or new.amount_received_minor is distinct from old.amount_received_minor
          or new.topup_claimed_at is distinct from old.topup_claimed_at)
     and exists (select 1 from public.tickets t where t.id = new.ticket_id and t.status in ('expired', 'closed')) then
    raise exception 'payments: ticket_closed';
  end if;
  return new;
end $$;
drop trigger if exists payments_closed_ticket_guard on public.payments;
create trigger payments_closed_ticket_guard before update on public.payments
  for each row execute function public.payments_closed_ticket_guard();

create or replace function public.refunds_closed_ticket_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.payments p join public.tickets t on t.id = p.ticket_id
              where p.id = new.payment_id and t.status in ('expired', 'closed')) then
    raise exception 'refunds: ticket_closed';
  end if;
  return new;
end $$;
drop trigger if exists refunds_closed_ticket_guard on public.refunds;
create trigger refunds_closed_ticket_guard before insert on public.refunds
  for each row execute function public.refunds_closed_ticket_guard();

-- ---------------------------------------------------------------------------
-- The purge now keeps the after-deletion notice.
-- It is the same function as in patch 0011 with one change: the reminder row of kind post_deletion_notice survives, so
-- that the notice can be sent after the data is gone. The row holds no personal data (a ticket, a kind, a date, a status).
-- ---------------------------------------------------------------------------
create or replace function public.purge_ticket(p_ticket_id uuid, p_reason text default 'scheduled')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_answers int; v_events int; v_docs int; v_links int; v_reminders int; v_refunds int; v_purged timestamptz;
begin
  select purged_at into v_purged from public.tickets where id = p_ticket_id for update;
  if not found then raise exception 'ticket not found'; end if;
  if v_purged is not null then return jsonb_build_object('already_purged', true); end if;

  perform set_config('app.allow_purge', 'on', true);

  delete from public.ticket_answers where ticket_id = p_ticket_id;      get diagnostics v_answers = row_count;
  delete from public.ticket_events  where ticket_id = p_ticket_id;      get diagnostics v_events = row_count;
  delete from public.secure_links   where ticket_id = p_ticket_id;      get diagnostics v_links = row_count;
  -- The warnings go; the notice that the files were deleted stays until it has been sent.
  delete from public.reminders      where ticket_id = p_ticket_id and kind <> 'post_deletion_notice';
  get diagnostics v_reminders = row_count;
  update public.documents set storage_path = null, original_filename = null, deleted_at = coalesce(deleted_at, now())
   where ticket_id = p_ticket_id;                                       get diagnostics v_docs = row_count;
  update public.payments set sender_name = null where ticket_id = p_ticket_id;
  -- A refund account that was never used is personal data too, and goes with the rest.
  update public.refunds set details_ciphertext = null, details_key_id = null
   where payment_id in (select id from public.payments where ticket_id = p_ticket_id) and details_ciphertext is not null;
  get diagnostics v_refunds = row_count;
  update public.deliveries set last_error = null where ticket_id = p_ticket_id;
  update public.tickets set summary = null, source_page = null, current_stage = null, purged_at = now()
   where id = p_ticket_id;

  insert into public.ticket_events (ticket_id, event_type, actor_type, payload, visible_to_customer)
  values (p_ticket_id, 'purged', 'system', jsonb_build_object('reason', p_reason), true);
  perform set_config('app.allow_purge', 'off', true);

  perform public.audit('system', null, 'ticket_purged', 'ticket', p_ticket_id,
    jsonb_build_object('reason', p_reason, 'answers', v_answers, 'events', v_events, 'documents', v_docs,
                       'secure_links', v_links, 'reminders', v_reminders, 'refund_details', v_refunds));
  return jsonb_build_object('answers', v_answers, 'events', v_events, 'documents', v_docs,
                            'secure_links', v_links, 'reminders', v_reminders, 'refund_details', v_refunds);
end $$;
revoke all on function public.purge_ticket(uuid, text) from public, anon, authenticated;
grant execute on function public.purge_ticket(uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- 1. Unpaid requests expire. Only a payment that is still pending expires: a payment the customer has claimed is waiting
-- for an operator and never expires on a timer (amendment A16). The ticket is kept for a short time so that an operator
-- can still reopen it, then purged.
-- ---------------------------------------------------------------------------
create or replace function public.job_expire_unpaid(p_limit int default 20)
returns int
language plpgsql security definer set search_path = '' as $$
declare r record; v_hours int; n int := 0;
begin
  v_hours := least(greatest(coalesce((select (s.value #>> '{}')::int from public.app_settings s where s.key = 'unpaid_purge_hours'), 24), 1), 72);
  for r in
    select p.id as payment_id, p.reference as payment_reference, t.id as ticket_id
      from public.payments p join public.tickets t on t.id = p.ticket_id
     where p.status = 'pending' and p.expires_at is not null and p.expires_at < now()
       and t.status = 'awaiting_payment' and t.purged_at is null
     order by p.expires_at
     limit least(greatest(coalesce(p_limit, 20), 1), 100)
       for update of p, t skip locked
  loop
    update public.payments set status = 'expired' where id = r.payment_id;
    update public.tickets
       set status = 'expired', close_reason = 'unpaid_expiry', purge_due_at = now() + make_interval(hours => v_hours)
     where id = r.ticket_id;
    insert into public.ticket_events (ticket_id, event_type, actor_type, payload, visible_to_customer)
    values (r.ticket_id, 'payment_expired', 'system', jsonb_build_object('payment_reference', r.payment_reference, 'reason', 'unpaid'), true);
    perform public.audit('system', null, 'expire payment', 'payments', r.payment_id, jsonb_build_object('purge_in_hours', v_hours));
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.job_expire_unpaid(int) from public, anon, authenticated;
grant execute on function public.job_expire_unpaid(int) to service_role;

-- ---------------------------------------------------------------------------
-- 2. Unsettled underpayments close (amendment A22). An underpayment past its settle-by date, with no refund request
-- waiting to be paid and no top-up claim waiting for an operator, closes its ticket as unpaid. A refund request is never
-- expired, so the sealed account details are not lost before the refund is paid. A claim waiting for an operator is
-- shown to staff as overdue instead. The payment stays underpaid, so the amount received stays in the business record.
-- ---------------------------------------------------------------------------
create or replace function public.job_expire_underpaid(p_limit int default 20)
returns int
language plpgsql security definer set search_path = '' as $$
declare r record; v_hours int; n int := 0;
begin
  v_hours := least(greatest(coalesce((select (s.value #>> '{}')::int from public.app_settings s where s.key = 'unpaid_purge_hours'), 24), 1), 72);
  for r in
    select p.id as payment_id, p.reference as payment_reference, t.id as ticket_id
      from public.payments p join public.tickets t on t.id = p.ticket_id
     where p.status = 'underpaid' and p.settle_by is not null and p.settle_by < now()
       and p.topup_claimed_at is null
       and not exists (select 1 from public.refunds f where f.payment_id = p.id and f.status in ('requested', 'approved'))
       and t.status = 'awaiting_payment' and t.purged_at is null
     order by p.settle_by
     limit least(greatest(coalesce(p_limit, 20), 1), 100)
       for update of p, t skip locked
  loop
    update public.tickets
       set status = 'expired', close_reason = 'unpaid_expiry', purge_due_at = now() + make_interval(hours => v_hours)
     where id = r.ticket_id;
    insert into public.ticket_events (ticket_id, event_type, actor_type, payload, visible_to_customer)
    values (r.ticket_id, 'payment_expired', 'system', jsonb_build_object('payment_reference', r.payment_reference, 'reason', 'underpaid_not_settled'), true);
    perform public.audit('system', null, 'close unsettled underpayment', 'payments', r.payment_id, jsonb_build_object('purge_in_hours', v_hours));
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.job_expire_underpaid(int) from public, anon, authenticated;
grant execute on function public.job_expire_underpaid(int) to service_role;

-- ---------------------------------------------------------------------------
-- 3. A ticket that waits on the customer for too long closes. A ticket is waiting on the customer when its status is
-- awaiting_customer or on_hold. Its deadline is its own hold_until if a step set one, otherwise the hold limit (setting
-- hold_max_days, 14) after its last change. An on-hold ticket closes as hold_timeout and any other as abandoned. Both
-- are due for purge at once. No step in the library built so far puts a ticket in either state; this is ready for the
-- steps that will (hold and refer, awaiting customer action).
-- ---------------------------------------------------------------------------
create or replace function public.job_expire_waiting(p_limit int default 20)
returns int
language plpgsql security definer set search_path = '' as $$
declare r record; v_days int; n int := 0;
begin
  v_days := least(greatest(coalesce((select (s.value #>> '{}')::int from public.app_settings s where s.key = 'hold_max_days'), 14), 1), 90);
  for r in
    select t.id as ticket_id, t.status as ticket_status
      from public.tickets t
     where t.purged_at is null and t.status in ('awaiting_customer', 'on_hold')
       and coalesce(t.hold_until, t.updated_at + make_interval(days => v_days)) < now()
     order by coalesce(t.hold_until, t.updated_at + make_interval(days => v_days))
     limit least(greatest(coalesce(p_limit, 20), 1), 100)
       for update of t skip locked
  loop
    update public.tickets
       set status = 'closed', close_reason = case when r.ticket_status = 'on_hold' then 'hold_timeout' else 'abandoned' end,
           purge_due_at = now()
     where id = r.ticket_id;
    insert into public.ticket_events (ticket_id, event_type, actor_type, payload, visible_to_customer)
    values (r.ticket_id, 'closed_waiting', 'system', jsonb_build_object('reason', case when r.ticket_status = 'on_hold' then 'hold_timeout' else 'abandoned' end), true);
    perform public.audit('system', null, 'close waiting ticket', 'tickets', r.ticket_id, jsonb_build_object('was', r.ticket_status));
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.job_expire_waiting(int) from public, anon, authenticated;
grant execute on function public.job_expire_waiting(int) to service_role;

-- ---------------------------------------------------------------------------
-- 4. The purge, in two steps because files live outside the database. The server layer asks which tickets are due and
-- which files each holds, deletes the files, and only then asks for those tickets to be purged. A ticket with a refund
-- request still waiting to be paid is never listed, because the purge would destroy the sealed account details.
-- ---------------------------------------------------------------------------
create or replace function public.job_due_for_purge(p_limit int default 20)
returns table (out_ticket_id uuid, out_reference text, out_paths text[])
language plpgsql stable security definer set search_path = '' as $$
begin
  return query
    select t.id, t.reference,
           coalesce((select array_agg(d.storage_path order by d.created_at) from public.documents d
                      where d.ticket_id = t.id and d.storage_path is not null), '{}'::text[])
      from public.tickets t
     where t.purged_at is null and t.purge_due_at is not null and t.purge_due_at <= now()
       and not exists (select 1 from public.refunds f join public.payments p on p.id = f.payment_id
                        where p.ticket_id = t.id and f.status in ('requested', 'approved'))
     order by t.purge_due_at
     limit least(greatest(coalesce(p_limit, 20), 1), 100);
end $$;
revoke all on function public.job_due_for_purge(int) from public, anon, authenticated;
grant execute on function public.job_due_for_purge(int) to service_role;

-- Purges the tickets whose files the server has already deleted. Each ticket is checked again under its own lock and is
-- purged in its own sub-transaction, so one failure never stops the others. Only a state code is reported on failure,
-- because a database message can quote a customer's data.
create or replace function public.job_purge_tickets(p_ids uuid[])
returns table (out_ticket_id uuid, out_ok boolean, out_error text)
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; t record;
begin
  foreach v_id in array coalesce(p_ids, '{}'::uuid[]) loop
    out_ticket_id := v_id; out_ok := false; out_error := null;
    begin
      select tk.id, tk.close_reason, tk.status, tk.purge_due_at, tk.purged_at into t
        from public.tickets tk where tk.id = v_id for update;
      if not found then
        out_error := 'not_found';
      elsif t.purged_at is not null then
        out_ok := true;
      elsif t.purge_due_at is null or t.purge_due_at > now() then
        out_error := 'not_due';
      elsif exists (select 1 from public.refunds f join public.payments p on p.id = f.payment_id
                     where p.ticket_id = t.id and f.status in ('requested', 'approved')) then
        out_error := 'refund_open';
      else
        perform public.purge_ticket(v_id, 'scheduled:' || coalesce(t.close_reason, t.status));
        out_ok := true;
      end if;
    exception when others then
      out_ok := false; out_error := 'sqlstate_' || sqlstate;
    end;
    return next;
  end loop;
end $$;
revoke all on function public.job_purge_tickets(uuid[]) from public, anon, authenticated;
grant execute on function public.job_purge_tickets(uuid[]) to service_role;

-- ---------------------------------------------------------------------------
-- 5. Reminder and notice emails. job_claim_reminders first skips the ones that no longer make sense, then returns the
-- ones that are due, with the address to send to. It changes nothing else: the server sends, then reports the results to
-- job_record_reminders. The email provider is given the reminder's id as its idempotency key, so a result that failed to
-- save never causes a second email.
--   - A warning is sent only while the ticket is still delivered and its deletion date is still ahead.
--   - When both warnings are due at once (the schedule was down), only the later one is sent.
--   - The after-deletion notice is sent only once the ticket has really been purged.
--   - A reminder needs a customer with a verified address; without one it is skipped.
-- ---------------------------------------------------------------------------
create or replace function public.job_claim_reminders(p_limit int default 15)
returns table (out_reminder_id uuid, out_kind text, out_reference text, out_is_test boolean, out_purge_due_at timestamptz,
               out_email text, out_language text, out_attempts int)
language plpgsql security definer set search_path = '' as $$
begin
  update public.reminders r set status = 'skipped'
    from public.tickets t
   where r.ticket_id = t.id and r.status = 'scheduled' and r.scheduled_for <= now()
     and r.kind in ('deletion_warning_1', 'deletion_warning_2', 'post_deletion_notice')
     and (
          (r.kind in ('deletion_warning_1', 'deletion_warning_2')
            and (t.status <> 'delivered' or t.purged_at is not null or t.purge_due_at is null or t.purge_due_at <= now()))
       or (r.kind = 'deletion_warning_1'
            and exists (select 1 from public.reminders w where w.ticket_id = r.ticket_id and w.kind = 'deletion_warning_2'
                         and w.status = 'scheduled' and w.scheduled_for <= now()))
       or not exists (select 1 from public.customers c where c.id = t.customer_id and c.email is not null and c.email_verified_at is not null)
     );

  return query
    select r.id, r.kind, t.reference, t.is_test, t.purge_due_at, c.email, t.language, r.attempts
      from public.reminders r
      join public.tickets t on t.id = r.ticket_id
      join public.customers c on c.id = t.customer_id
     where r.status = 'scheduled' and r.scheduled_for <= now() and r.attempts < 5
       and c.email is not null and c.email_verified_at is not null
       and ((r.kind in ('deletion_warning_1', 'deletion_warning_2') and t.status = 'delivered' and t.purged_at is null and t.purge_due_at > now())
         or (r.kind = 'post_deletion_notice' and t.purged_at is not null))
     order by r.scheduled_for
     limit least(greatest(coalesce(p_limit, 15), 1), 200);
end $$;
revoke all on function public.job_claim_reminders(int) from public, anon, authenticated;
grant execute on function public.job_claim_reminders(int) to service_role;

-- p_results is an array of {id, ok, error?, retryable?}. A failure that cannot clear (retryable false) or a fifth failure
-- marks the reminder failed; any other failure leaves it scheduled for the next run. `error` is a short code from the
-- email provider with no personal data.
create or replace function public.job_record_reminders(p_results jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare e jsonb; v_id uuid; v_ok boolean; v_retry boolean; v_err text; v_sent int := 0; v_again int := 0; v_failed int := 0; v_status text;
begin
  if p_results is null or jsonb_typeof(p_results) <> 'array' then raise exception 'job_record_reminders: invalid_results'; end if;
  for e in select * from jsonb_array_elements(p_results) loop
    v_id := (e ->> 'id')::uuid;
    v_ok := coalesce((e ->> 'ok')::boolean, false);
    v_retry := coalesce((e ->> 'retryable')::boolean, true);
    v_err := left(coalesce(e ->> 'error', 'unknown'), 100);
    if v_ok then
      update public.reminders set status = 'sent', sent_at = now(), attempts = attempts + 1, last_error = null, last_attempt_at = now()
       where id = v_id and status = 'scheduled';
      if found then v_sent := v_sent + 1; end if;
    else
      update public.reminders
         set attempts = attempts + 1, last_error = v_err, last_attempt_at = now(),
             status = case when not v_retry or attempts + 1 >= 5 then 'failed' else 'scheduled' end
       where id = v_id and status = 'scheduled'
      returning status into v_status;
      if found then
        if v_status = 'failed' then v_failed := v_failed + 1; else v_again := v_again + 1; end if;
      end if;
    end if;
  end loop;
  return jsonb_build_object('sent', v_sent, 'retry', v_again, 'failed', v_failed);
end $$;
revoke all on function public.job_record_reminders(jsonb) from public, anon, authenticated;
grant execute on function public.job_record_reminders(jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- 6. Files left behind. A file in the ticket-files bucket that no document row points to, and that is old enough not to
-- be an upload still being registered, is an orphan (a failed step, or a deletion that did not complete). The server
-- layer deletes them through the storage interface, which also removes the bytes; deleting the rows here would not.
-- ---------------------------------------------------------------------------
create or replace function public.job_orphan_files(p_older_than_hours int default 24, p_limit int default 50)
returns table (out_name text)
language plpgsql stable security definer set search_path = '' as $$
begin
  return query
    select o.name
      from storage.objects o
     where o.bucket_id = 'ticket-files' and o.name like 'tickets/%'
       and o.created_at < now() - make_interval(hours => greatest(coalesce(p_older_than_hours, 24), 1))
       and not exists (select 1 from public.documents d where d.storage_path = o.name)
     order by o.created_at
     limit least(greatest(coalesce(p_limit, 50), 1), 200);
end $$;
revoke all on function public.job_orphan_files(int, int) from public, anon, authenticated;
grant execute on function public.job_orphan_files(int, int) to service_role;

-- ---------------------------------------------------------------------------
-- 7. The run log and the health signal. A run is recorded once, when it ends. A run that never ends (for example one
-- stopped by a platform limit) leaves no row, so the schedule looks late, which is what the uptime check needs to see.
-- ---------------------------------------------------------------------------
create or replace function public.record_job_run(p_job text, p_started_at timestamptz, p_ok boolean, p_summary jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_job not in ('hourly', 'daily') then raise exception 'job_runs: invalid_job'; end if;
  insert into public.job_runs (job, started_at, ok, summary)
  values (p_job, coalesce(p_started_at, now()), coalesce(p_ok, false), coalesce(p_summary, '{}'::jsonb));
  delete from public.job_runs where finished_at < now() - interval '45 days';
end $$;
revoke all on function public.record_job_run(text, timestamptz, boolean, jsonb) from public, anon, authenticated;
grant execute on function public.record_job_run(text, timestamptz, boolean, jsonb) to service_role;

-- When each job last finished, and when it last finished without a problem. Read by the health check.
create or replace function public.job_status()
returns table (out_job text, out_last_run_at timestamptz, out_last_ok_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select j.job,
         (select max(r.finished_at) from public.job_runs r where r.job = j.job),
         (select max(r.finished_at) from public.job_runs r where r.job = j.job and r.ok)
    from (values ('hourly'), ('daily')) as j(job)
$$;
revoke all on function public.job_status() from public, anon, authenticated;
grant execute on function public.job_status() to service_role;

-- ---------------------------------------------------------------------------
-- 8. The staff payment queue gains claim_overdue: a payment the customer says they have made, whose window has ended,
-- is not expired (it is waiting for an operator) and is flagged instead. This is the queue of patch 0011 with one more
-- column at the end. Its return type changes, so it is dropped and made again.
-- ---------------------------------------------------------------------------
drop function if exists public.staff_payment_queue();
create function public.staff_payment_queue()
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
revoke all on function public.staff_payment_queue() from public, anon;
grant execute on function public.staff_payment_queue() to authenticated;

insert into public.applied_migrations (filename) values ('20261210000100_scheduled_jobs.sql')
on conflict (filename) do nothing;

commit;
