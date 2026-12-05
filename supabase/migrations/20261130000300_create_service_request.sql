-- Phase 3, request journey: create a service request in one atomic step.
-- The server layer validates and prices the request, encrypts sensitive answers and then calls this function once.
-- It writes the ticket, answers, frozen price lines, acknowledgements, the expected bank-transfer payment and the first
-- event together, so a failure leaves nothing half-created. Only the server layer (service role) may call it.
-- Safe to run twice. Wrapped in a transaction.
begin;

-- A browser sends this token with each submission. Sending the same one again returns the first ticket instead of making another.
alter table public.tickets add column if not exists submission_token text;
create unique index if not exists tickets_submission_token_idx
  on public.tickets (customer_id, submission_token) where submission_token is not null;

create or replace function public.create_service_request(
  p_ticket_id          uuid,
  p_customer_id        uuid,
  p_service_version_id uuid,
  p_language           text,
  p_is_test            boolean,
  p_submission_token   text,
  p_summary            text,
  p_currency           text,
  p_plain_answers      jsonb,   -- {"field_key": value}
  p_sensitive_answers  jsonb,   -- {"field_key": {"hex": "<ciphertext as hex>", "key_id": "k1"}}
  p_price_lines        jsonb,   -- [{"line_type","description","price_key","quantity","unit_amount_minor","list_unit_amount_minor","amount_minor"}]
  p_acknowledgements   jsonb    -- [{"kind","text_version","language"}] and both kinds are required
)
returns table (out_ticket_id uuid, out_reference text, out_payment_id uuid, out_payment_reference text,
               out_amount_minor bigint, out_currency text, out_expires_at timestamptz, out_created boolean)
language plpgsql security definer set search_path = '' as $$
declare
  v_customer record; v_version record; v_existing record; v_method record;
  v_total bigint := 0; v_line jsonb; v_key text; v_val jsonb; v_hex text; v_kind text;
  v_kinds text[] := '{}'; v_count int; v_hours int; v_exp timestamptz;
  v_ref text; v_pay_id uuid; v_pay_ref text;
begin
  -- 1. Shape checks. Each failure carries a short code the server layer turns into a message.
  if p_language is null or p_language not in ('en', 'yo', 'ha', 'pcm') then raise exception 'create_service_request: invalid_language'; end if;
  if p_submission_token is null or p_submission_token !~ '^[A-Za-z0-9_-]{8,100}$' then raise exception 'create_service_request: invalid_submission_token'; end if;
  if p_currency is null or p_currency !~ '^[A-Z]{3}$' then raise exception 'create_service_request: invalid_currency'; end if;
  if p_summary is not null and length(p_summary) > 200 then raise exception 'create_service_request: invalid_summary'; end if;
  if jsonb_typeof(p_plain_answers) is distinct from 'object' or jsonb_typeof(p_sensitive_answers) is distinct from 'object' then
    raise exception 'create_service_request: invalid_answers';
  end if;
  if jsonb_typeof(p_price_lines) is distinct from 'array' or jsonb_array_length(p_price_lines) = 0 then raise exception 'create_service_request: invalid_price_lines'; end if;
  if jsonb_typeof(p_acknowledgements) is distinct from 'array' then raise exception 'create_service_request: invalid_acknowledgements'; end if;

  -- 2. The customer must exist and have a verified email, because deliveries go by email (specification Section 5).
  select c.id, c.email_verified_at into v_customer from public.customers c where c.id = p_customer_id;
  if not found then raise exception 'create_service_request: customer_not_found'; end if;
  if v_customer.email_verified_at is null then raise exception 'create_service_request: customer_email_not_verified'; end if;

  -- 3. A repeated submission returns the first ticket.
  select t.id, t.service_version_id into v_existing
    from public.tickets t where t.customer_id = p_customer_id and t.submission_token = p_submission_token;
  if found then
    if v_existing.service_version_id is distinct from p_service_version_id then raise exception 'create_service_request: submission_token_reused'; end if;
    return query
      select t.id, t.reference, p.id, p.reference, p.amount_expected_minor, p.currency, p.expires_at, false
        from public.tickets t join public.payments p on p.ticket_id = t.id
       where t.id = v_existing.id order by p.created_at limit 1;
    return;
  end if;

  -- 4. The service version. Real requests need a live service; test requests may use a draft but never a superseded version.
  select v.id, v.status into v_version from public.service_versions v where v.id = p_service_version_id;
  if not found then raise exception 'create_service_request: version_not_found'; end if;
  if p_is_test then
    if v_version.status = 'superseded' then raise exception 'create_service_request: service_not_available'; end if;
  elsif not exists (select 1 from public.available_services a where a.current_version_id = p_service_version_id) then
    raise exception 'create_service_request: service_not_available';
  end if;

  -- 5. Bank transfer stays inactive until the business account details are entered, so a real customer is never sent to a placeholder.
  select pm.id, pm.active into v_method from public.payment_methods pm where pm.code = 'bank_transfer';
  if not found then raise exception 'create_service_request: payment_method_missing'; end if;
  if not p_is_test and not v_method.active then raise exception 'create_service_request: payment_method_inactive'; end if;

  -- 6. Price lines: whole minor units, amount equal to unit price times quantity, and something to pay.
  for v_line in select * from jsonb_array_elements(p_price_lines) loop
    if jsonb_typeof(v_line) <> 'object'
       or coalesce(v_line ->> 'line_type', '') not in ('base', 'per_unit', 'add_on', 'adjustment')
       or length(coalesce(v_line ->> 'description', '')) not between 1 and 200
       or coalesce(v_line ->> 'quantity', '') !~ '^[0-9]{1,6}$' or (v_line ->> 'quantity')::int < 1
       or coalesce(v_line ->> 'unit_amount_minor', '') !~ '^[0-9]{1,15}$'
       or coalesce(v_line ->> 'amount_minor', '') !~ '^[0-9]{1,15}$'
       or (v_line ? 'list_unit_amount_minor' and jsonb_typeof(v_line -> 'list_unit_amount_minor') <> 'null' and (v_line ->> 'list_unit_amount_minor') !~ '^[0-9]{1,15}$')
       or (v_line ? 'price_key' and jsonb_typeof(v_line -> 'price_key') <> 'null' and length(v_line ->> 'price_key') > 60)
    then raise exception 'create_service_request: invalid_price_lines'; end if;
    if (v_line ->> 'amount_minor')::bigint <> (v_line ->> 'unit_amount_minor')::bigint * (v_line ->> 'quantity')::int then
      raise exception 'create_service_request: price_line_mismatch';
    end if;
    v_total := v_total + (v_line ->> 'amount_minor')::bigint;
  end loop;
  if v_total <= 0 then raise exception 'create_service_request: nothing_to_pay'; end if;

  -- 7. Both acknowledgements are required at the payment step (specification Section 11).
  for v_line in select * from jsonb_array_elements(p_acknowledgements) loop
    v_kind := v_line ->> 'kind';
    if jsonb_typeof(v_line) <> 'object' or v_kind is null or v_kind not in ('deletion_terms', 'scope_statement')
       or length(coalesce(v_line ->> 'text_version', '')) not between 1 and 200
       or coalesce(v_line ->> 'language', '') not in ('en', 'yo', 'ha', 'pcm')
       or v_kind = any (v_kinds)
    then raise exception 'create_service_request: invalid_acknowledgements'; end if;
    v_kinds := v_kinds || v_kind;
  end loop;
  if not (v_kinds @> array['deletion_terms', 'scope_statement']) then raise exception 'create_service_request: acknowledgement_required'; end if;

  -- 8. Answers: valid keys, no key in both groups, and ciphertext only for sensitive answers.
  select (select count(*) from jsonb_object_keys(p_plain_answers)) + (select count(*) from jsonb_object_keys(p_sensitive_answers)) into v_count;
  if v_count > 100 then raise exception 'create_service_request: too_many_answers'; end if;
  if exists (select 1 from jsonb_object_keys(p_plain_answers) k where p_sensitive_answers ? k) then raise exception 'create_service_request: answer_key_clash'; end if;
  for v_key, v_val in select key, value from jsonb_each(p_plain_answers) loop
    if v_key !~ '^[a-z][a-z0-9_]{0,59}$' or v_val = 'null'::jsonb then raise exception 'create_service_request: invalid_answers'; end if;
  end loop;
  for v_key, v_val in select key, value from jsonb_each(p_sensitive_answers) loop
    v_hex := v_val ->> 'hex';
    if v_key !~ '^[a-z][a-z0-9_]{0,59}$' or jsonb_typeof(v_val) <> 'object'
       or v_hex is null or v_hex !~ '^[0-9a-f]+$' or length(v_hex) % 2 <> 0 or length(v_hex) < 58 or length(v_hex) > 131072
       or coalesce(v_val ->> 'key_id', '') !~ '^[A-Za-z0-9_-]{1,32}$'
    then raise exception 'create_service_request: invalid_sensitive_answers'; end if;
  end loop;

  -- 9. Write everything. Any failure from here rolls the whole call back.
  insert into public.tickets (id, channel, ticket_type, customer_id, service_version_id, status, current_stage,
                              language, is_test, summary, submission_token)
  values (p_ticket_id, 'website', 'service_request', p_customer_id, p_service_version_id, 'awaiting_payment', 'payment',
          p_language, p_is_test, p_summary, p_submission_token)
  returning reference into v_ref;

  for v_key, v_val in select key, value from jsonb_each(p_plain_answers) loop
    insert into public.ticket_answers (ticket_id, field_key, is_sensitive, value) values (p_ticket_id, v_key, false, v_val);
  end loop;
  for v_key, v_val in select key, value from jsonb_each(p_sensitive_answers) loop
    insert into public.ticket_answers (ticket_id, field_key, is_sensitive, ciphertext, key_id)
    values (p_ticket_id, v_key, true, decode(v_val ->> 'hex', 'hex'), v_val ->> 'key_id');
  end loop;

  for v_line in select * from jsonb_array_elements(p_price_lines) loop
    insert into public.price_lines (ticket_id, line_type, description, price_key, quantity, unit_amount_minor,
                                    list_unit_amount_minor, amount_minor, currency)
    values (p_ticket_id, v_line ->> 'line_type', v_line ->> 'description', nullif(v_line ->> 'price_key', ''),
            (v_line ->> 'quantity')::int, (v_line ->> 'unit_amount_minor')::bigint,
            nullif(v_line ->> 'list_unit_amount_minor', '')::bigint, (v_line ->> 'amount_minor')::bigint, p_currency);
  end loop;

  for v_line in select * from jsonb_array_elements(p_acknowledgements) loop
    insert into public.acknowledgements (ticket_id, kind, text_version, language)
    values (p_ticket_id, v_line ->> 'kind', v_line ->> 'text_version', v_line ->> 'language');
  end loop;

  v_hours := coalesce((select (s.value #>> '{}')::int from public.app_settings s where s.key = 'unpaid_expiry_hours'), 72);
  v_exp := now() + make_interval(hours => v_hours);
  insert into public.payments (ticket_id, payment_method_id, purpose, currency, amount_expected_minor, status, expires_at)
  values (p_ticket_id, v_method.id, 'full', p_currency, v_total, 'pending', v_exp)
  returning id, reference into v_pay_id, v_pay_ref;

  insert into public.ticket_events (ticket_id, event_type, actor_type, actor_id, payload, visible_to_customer)
  values (p_ticket_id, 'request_submitted', 'customer', p_customer_id,
          jsonb_build_object('payment_reference', v_pay_ref, 'amount_minor', v_total, 'currency', p_currency), true);

  return query select p_ticket_id, v_ref, v_pay_id, v_pay_ref, v_total, p_currency, v_exp, true;
end $$;

revoke all on function public.create_service_request(uuid, uuid, uuid, text, boolean, text, text, text, jsonb, jsonb, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.create_service_request(uuid, uuid, uuid, text, boolean, text, text, text, jsonb, jsonb, jsonb, jsonb)
  to service_role;

insert into public.applied_migrations (filename) values ('20261130000300_create_service_request.sql')
on conflict (filename) do nothing;

commit;
