-- An admin edits drafts, starts a new version of a published service and copies a service (A31). Safe to run twice.
begin;

create or replace function public.admin_new_version(p_version_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_src public.service_versions; v_new uuid;
begin
  if public.staff_id() is null or public.staff_role() is distinct from 'admin' then raise exception 'admin_new_version: not_admin'; end if;
  select * into v_src from public.service_versions where id = p_version_id;
  if not found then raise exception 'admin_new_version: not_found'; end if;
  select id into v_new from public.service_versions where service_id = v_src.service_id and status = 'draft' limit 1;
  if v_new is not null then return v_new; end if;
  v_new := gen_random_uuid();
  insert into public.service_versions
  select (jsonb_populate_record(v_src, jsonb_build_object('id', v_new, 'status', 'draft', 'approved_by', null, 'approved_at', null,
    'published_by', null, 'published_at', null, 'created_at', now(), 'updated_at', now(),
    'version_number', (select max(version_number) + 1 from public.service_versions where service_id = v_src.service_id)))).*;
  insert into public.service_translations
  select (jsonb_populate_record(t, jsonb_build_object('id', gen_random_uuid(), 'service_version_id', v_new, 'complete', false,
    'reviewed_by', null, 'reviewed_at', null))).*
    from public.service_translations t where t.service_version_id = p_version_id;
  return v_new;
end $$;

create or replace function public.admin_copy_service(p_version_id uuid, p_slug text, p_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_src public.service_versions; v_service uuid := gen_random_uuid(); v_new uuid := gen_random_uuid(); v_staff uuid := public.staff_id();
begin
  if v_staff is null or public.staff_role() is distinct from 'admin' then raise exception 'admin_copy_service: not_admin'; end if;
  if p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or length(trim(p_name)) = 0 then raise exception 'admin_copy_service: bad_name'; end if;
  select * into v_src from public.service_versions where id = p_version_id;
  if not found then raise exception 'admin_copy_service: not_found'; end if;
  insert into public.services
  select (jsonb_populate_record(s, jsonb_build_object('id', v_service, 'slug', p_slug, 'status', 'draft',
    'current_version_id', null, 'created_at', now(), 'updated_at', now()))).*
    from public.services s where s.id = v_src.service_id;
  insert into public.service_versions
  select (jsonb_populate_record(v_src, jsonb_build_object('id', v_new, 'service_id', v_service, 'version_number', 1, 'status', 'draft',
    'approved_by', null, 'approved_at', null, 'published_by', null, 'published_at', null, 'created_at', now(), 'updated_at', now()))).*;
  insert into public.service_translations
  select (jsonb_populate_record(t, jsonb_build_object('id', gen_random_uuid(), 'service_version_id', v_new, 'complete', false,
    'reviewed_by', null, 'reviewed_at', null, 'labels', t.labels || jsonb_build_object('service.name', trim(p_name))))).*
    from public.service_translations t where t.service_version_id = p_version_id;
  insert into public.prices
  select (jsonb_populate_record(null::public.prices, to_jsonb(p) || jsonb_build_object('id', gen_random_uuid(), 'service_id', v_service, 'created_by', v_staff, 'created_at', now()))).*
    from (select distinct on (price_key) * from public.prices where service_id = v_src.service_id
          order by price_key, effective_from desc, created_at desc) p;
  return v_new;
end $$;

create or replace function public.admin_save_draft(p_version_id uuid, p_form jsonb, p_labels jsonb, p_scope text, p_notice text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if public.staff_id() is null or public.staff_role() is distinct from 'admin' then raise exception 'admin_save_draft: not_admin'; end if;
  update public.service_versions set form_schema = p_form where id = p_version_id and status = 'draft';
  if not found then raise exception 'admin_save_draft: not_a_draft'; end if;
  update public.service_translations
     set labels = p_labels, scope_statement = p_scope, messages = messages || jsonb_build_object('notice.summary', p_notice)
   where service_version_id = p_version_id and language = 'en';
end $$;

revoke all on function public.admin_new_version(uuid), public.admin_copy_service(uuid, text, text),
  public.admin_save_draft(uuid, jsonb, jsonb, text, text) from public, anon;
grant execute on function public.admin_new_version(uuid), public.admin_copy_service(uuid, text, text),
  public.admin_save_draft(uuid, jsonb, jsonb, text, text) to authenticated;

insert into public.applied_migrations (filename) values ('20261224000100_admin_drafts.sql')
on conflict (filename) do nothing;

commit;
