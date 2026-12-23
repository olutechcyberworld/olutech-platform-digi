-- The service editor also saves help text for each question. Safe to run twice.
begin;

drop function if exists public.admin_save_draft(uuid, jsonb, jsonb, text, text);

create or replace function public.admin_save_draft(p_version_id uuid, p_form jsonb, p_labels jsonb, p_instructions jsonb, p_scope text, p_notice text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if public.staff_id() is null or public.staff_role() is distinct from 'admin' then raise exception 'admin_save_draft: not_admin'; end if;
  update public.service_versions set form_schema = p_form where id = p_version_id and status = 'draft';
  if not found then raise exception 'admin_save_draft: not_a_draft'; end if;
  update public.service_translations
     set labels = p_labels, instructions = p_instructions, scope_statement = p_scope,
         messages = messages || jsonb_build_object('notice.summary', p_notice)
   where service_version_id = p_version_id and language = 'en';
end $$;

revoke all on function public.admin_save_draft(uuid, jsonb, jsonb, jsonb, text, text) from public, anon;
grant execute on function public.admin_save_draft(uuid, jsonb, jsonb, jsonb, text, text) to authenticated;

insert into public.applied_migrations (filename) values ('20261227000100_draft_help_text.sql')
on conflict (filename) do nothing;

commit;
