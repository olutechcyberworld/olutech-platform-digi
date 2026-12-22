-- A customer may replace their answers until a staff member holds the request. The price may not change. Safe to run twice.
begin;

create or replace function public.update_service_request(
  p_ticket_id uuid, p_customer_id uuid, p_total_minor bigint, p_plain_answers jsonb, p_sensitive_answers jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_ticket record; v_total bigint; v_key text; v_val jsonb;
begin
  select t.customer_id, t.assignee_id, t.status into v_ticket from public.tickets t where t.id = p_ticket_id for update;
  if not found or v_ticket.customer_id is distinct from p_customer_id then raise exception 'update_service_request: ticket_not_found'; end if;
  if v_ticket.assignee_id is not null or v_ticket.status not in ('awaiting_payment', 'in_progress') then
    raise exception 'update_service_request: not_editable';
  end if;
  select sum(l.amount_minor) into v_total from public.price_lines l where l.ticket_id = p_ticket_id;
  if v_total is distinct from p_total_minor then raise exception 'update_service_request: price_changed'; end if;

  delete from public.ticket_answers where ticket_id = p_ticket_id;
  for v_key, v_val in select key, value from jsonb_each(p_plain_answers) loop
    insert into public.ticket_answers (ticket_id, field_key, is_sensitive, value) values (p_ticket_id, v_key, false, v_val);
  end loop;
  for v_key, v_val in select key, value from jsonb_each(p_sensitive_answers) loop
    insert into public.ticket_answers (ticket_id, field_key, is_sensitive, ciphertext, key_id)
    values (p_ticket_id, v_key, true, decode(v_val ->> 'hex', 'hex'), v_val ->> 'key_id');
  end loop;
  insert into public.ticket_events (ticket_id, event_type, actor_type, actor_id, payload, visible_to_customer)
  values (p_ticket_id, 'request_edited', 'customer', p_customer_id, '{}'::jsonb, true);
end $$;

revoke all on function public.update_service_request(uuid, uuid, bigint, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.update_service_request(uuid, uuid, bigint, jsonb, jsonb) to service_role;

-- The NERD draft's NIN takes exactly 11 digits.
update public.service_versions v set form_schema = $f${"version":1,"sections":[{"key":"about_you","fields":[{"key":"full_name","type":"text","required":true,"maxLength":120},{"key":"phone","type":"phone","required":true},{"key":"date_of_birth","type":"date","required":true,"sensitive":true},{"key":"nin","type":"text","required":true,"maxLength":11,"sensitive":true,"minLength":11,"digits":true}]},{"key":"school","fields":[{"key":"institution","type":"text","required":true,"maxLength":160},{"key":"department","type":"text","required":true,"maxLength":160},{"key":"matric_number","type":"text","required":true,"maxLength":160,"sensitive":true},{"key":"jamb_number","type":"text","required":true,"maxLength":160,"sensitive":true},{"key":"graduation_year","type":"text","required":true,"maxLength":4,"minLength":4},{"key":"project_title","type":"text","required":true,"maxLength":300},{"key":"supervisor_name","type":"text","required":true,"maxLength":160}]},{"key":"documents","fields":[{"key":"project_file","type":"file","required":true,"accept":["application/pdf"],"maxFiles":1,"maxBytes":10485760},{"key":"statement_of_result","type":"file","required":true,"accept":["application/pdf","image/jpeg","image/png"],"maxFiles":1,"maxBytes":5242880},{"key":"passport_photo","type":"file","required":true,"accept":["image/jpeg","image/png"],"maxFiles":1,"maxBytes":2097152},{"key":"nin_slip","type":"file","required":true,"accept":["application/pdf","image/jpeg","image/png"],"maxFiles":1,"maxBytes":2097152},{"key":"approval_page","type":"file","required":true,"accept":["application/pdf","image/jpeg","image/png"],"maxFiles":1,"maxBytes":5242880}]}]}$f$::jsonb
  from public.services s
 where s.id = v.service_id and s.slug = 'nerd-enrolment' and v.status = 'draft';

insert into public.applied_migrations (filename) values ('20261222000100_edit_request.sql')
on conflict (filename) do nothing;

commit;
