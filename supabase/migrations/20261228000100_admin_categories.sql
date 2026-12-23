-- An admin adds, renames and deletes service categories, and moves a service between them (A34). Safe to run twice.
begin;

create or replace function public.admin_save_category(p_category_id uuid, p_name text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_name text := trim(p_name); v_slug text;
begin
  if public.staff_id() is null or public.staff_role() is distinct from 'admin' then raise exception 'admin_save_category: not_admin'; end if;
  v_slug := trim(both '-' from regexp_replace(lower(v_name), '[^a-z0-9]+', '-', 'g'));
  if v_slug = '' or length(v_name) > 60 then raise exception 'admin_save_category: bad_name'; end if;
  if exists (select 1 from public.service_categories c where lower(c.labels ->> 'en') = lower(v_name) and c.id is distinct from p_category_id) then
    raise exception 'admin_save_category: name_taken';
  end if;
  if p_category_id is null then
    insert into public.service_categories (slug, labels, sort_order)
    values (v_slug, jsonb_build_object('en', v_name), (select coalesce(max(sort_order), 0) + 10 from public.service_categories));
  else
    update public.service_categories set labels = labels || jsonb_build_object('en', v_name) where id = p_category_id;
  end if;
end $$;

create or replace function public.admin_delete_category(p_category_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if public.staff_id() is null or public.staff_role() is distinct from 'admin' then raise exception 'admin_delete_category: not_admin'; end if;
  if exists (select 1 from public.services where category_id = p_category_id) then raise exception 'admin_delete_category: in_use'; end if;
  delete from public.service_categories where id = p_category_id;
end $$;

create or replace function public.admin_set_category(p_service_id uuid, p_category_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if public.staff_id() is null or public.staff_role() is distinct from 'admin' then raise exception 'admin_set_category: not_admin'; end if;
  update public.services set category_id = p_category_id where id = p_service_id;
end $$;

revoke all on function public.admin_save_category(uuid, text), public.admin_delete_category(uuid), public.admin_set_category(uuid, uuid) from public, anon;
grant execute on function public.admin_save_category(uuid, text), public.admin_delete_category(uuid), public.admin_set_category(uuid, uuid) to authenticated;

insert into public.applied_migrations (filename) values ('20261228000100_admin_categories.sql')
on conflict (filename) do nothing;

commit;
