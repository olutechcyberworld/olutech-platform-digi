-- An admin creates a service from nothing and makes one unavailable, available again or removed (A33). Safe to run twice.
begin;

create or replace function public.admin_create_service(p_slug text, p_category text, p_form jsonb, p_rules jsonb, p_workflow jsonb,
  p_labels jsonb, p_scope text, p_notice text, p_price_minor bigint)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_staff uuid := public.staff_id(); v_category uuid; v_service uuid; v_version uuid;
begin
  if v_staff is null or public.staff_role() is distinct from 'admin' then raise exception 'admin_create_service: not_admin'; end if;
  if p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or length(p_slug) > 60 then raise exception 'admin_create_service: bad_name'; end if;
  if p_price_minor is null or p_price_minor < 0 or p_price_minor > 1000000000 then raise exception 'admin_create_service: bad_amount'; end if;
  select id into v_category from public.service_categories where slug = p_category;
  if v_category is null then raise exception 'admin_create_service: unknown_category'; end if;
  insert into public.services (category_id, slug, service_class) values (v_category, p_slug, 'remote') returning id into v_service;
  insert into public.service_versions (service_id, version_number, status, form_schema, workflow, pricing_rules, delivery_mode, grace_days)
  values (v_service, 1, 'draft', p_form, p_workflow, p_rules, 'attachment', 7) returning id into v_version;
  insert into public.service_translations (service_version_id, language, labels, messages, scope_statement)
  values (v_version, 'en', p_labels, jsonb_build_object('notice.summary', p_notice), p_scope);
  insert into public.prices (service_id, price_key, list_price_minor, reason, created_by)
  values (v_service, 'service', p_price_minor, 'Set when the service was created', v_staff);
  return v_version;
end $$;

-- Nothing is deleted: a removed service is hidden, and its requests and records stay.
create or replace function public.admin_set_service_status(p_service_id uuid, p_action text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if public.staff_id() is null or public.staff_role() is distinct from 'admin' then raise exception 'admin_set_service_status: not_admin'; end if;
  update public.services s set status = case
      when p_action = 'unavailable' and s.status = 'active' then 'paused'
      when p_action = 'remove' then 'retired'
      when p_action = 'restore' and s.status in ('paused', 'retired') then case when s.current_version_id is null then 'draft' else 'active' end
    end
   where s.id = p_service_id
     and (p_action = 'remove' or (p_action = 'unavailable' and s.status = 'active') or (p_action = 'restore' and s.status in ('paused', 'retired')));
  if not found then raise exception 'admin_set_service_status: not_possible'; end if;
end $$;

revoke all on function public.admin_create_service(text, text, jsonb, jsonb, jsonb, jsonb, text, text, bigint),
  public.admin_set_service_status(uuid, text) from public, anon;
grant execute on function public.admin_create_service(text, text, jsonb, jsonb, jsonb, jsonb, text, text, bigint),
  public.admin_set_service_status(uuid, text) to authenticated;

insert into public.applied_migrations (filename) values ('20261226000100_admin_services.sql')
on conflict (filename) do nothing;

commit;
