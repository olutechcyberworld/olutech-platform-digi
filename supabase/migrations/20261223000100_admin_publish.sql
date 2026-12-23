-- One admin may publish (A30). Set require_second_approver to true to need two people again. Safe to run twice.
begin;

insert into public.app_settings (key, value, description)
values ('require_second_approver', 'false', 'When true, the person who approves a service version cannot publish it.')
on conflict (key) do nothing;

create or replace function public.service_versions_guard()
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
    if new.approved_by = new.published_by and exists (select 1 from public.app_settings s where s.key = 'require_second_approver' and s.value = 'true'::jsonb) then raise exception 'the approver and the publisher must be different people'; end if;
    if auth.uid() is not null and new.published_by is distinct from public.staff_id() then
      raise exception 'published_by must be the signed-in staff member';
    end if;
    new.published_at := coalesce(new.published_at, now());
  end if;
  return new;
end $$;

create or replace function public.admin_publish_service(p_version_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_staff uuid := public.staff_id(); v_service uuid;
begin
  if v_staff is null or public.staff_role() is distinct from 'admin' then raise exception 'admin_publish_service: not_admin'; end if;
  select service_id into v_service from public.service_versions where id = p_version_id and status = 'draft' for update;
  if not found then raise exception 'admin_publish_service: not_a_draft'; end if;
  update public.service_translations set complete = true, reviewed_by = v_staff, reviewed_at = now()
   where service_version_id = p_version_id and language = 'en';
  if not found then raise exception 'admin_publish_service: no_english_text'; end if;
  update public.service_versions set status = 'approved', approved_by = v_staff where id = p_version_id;
  update public.service_versions set status = 'published', published_by = v_staff where id = p_version_id;
  update public.services set status = 'active' where id = v_service;
end $$;

create or replace function public.admin_set_price(p_service_id uuid, p_price_key text, p_amount_minor bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare v_staff uuid := public.staff_id();
begin
  if v_staff is null or public.staff_role() is distinct from 'admin' then raise exception 'admin_set_price: not_admin'; end if;
  if p_amount_minor is null or p_amount_minor < 0 or p_amount_minor > 1000000000 then raise exception 'admin_set_price: bad_amount'; end if;
  if not exists (select 1 from public.prices where service_id = p_service_id and price_key = p_price_key) then
    raise exception 'admin_set_price: unknown_price';
  end if;
  insert into public.prices (service_id, price_key, list_price_minor, reason, created_by)
  values (p_service_id, p_price_key, p_amount_minor, 'Changed on the services page', v_staff);
end $$;

revoke all on function public.admin_publish_service(uuid), public.admin_set_price(uuid, text, bigint) from public, anon;
grant execute on function public.admin_publish_service(uuid), public.admin_set_price(uuid, text, bigint) to authenticated;

insert into public.applied_migrations (filename) values ('20261223000100_admin_publish.sql')
on conflict (filename) do nothing;

commit;
