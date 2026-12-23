-- An admin saves a draft's charges and express option (A32). Safe to run twice.
begin;

create or replace function public.admin_save_charges(p_version_id uuid, p_form jsonb, p_rules jsonb, p_workflow jsonb, p_labels jsonb, p_prices jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_staff uuid := public.staff_id(); v_service uuid; v_key text; v_val text;
begin
  if v_staff is null or public.staff_role() is distinct from 'admin' then raise exception 'admin_save_charges: not_admin'; end if;
  update public.service_versions set form_schema = p_form, pricing_rules = p_rules, workflow = p_workflow
   where id = p_version_id and status = 'draft' returning service_id into v_service;
  if v_service is null then raise exception 'admin_save_charges: not_a_draft'; end if;
  update public.service_translations set labels = p_labels where service_version_id = p_version_id and language = 'en';
  for v_key, v_val in select key, value from jsonb_each_text(p_prices) loop
    insert into public.prices (service_id, price_key, list_price_minor, reason, created_by)
    values (v_service, v_key, v_val::bigint, 'Set in the service editor', v_staff);
  end loop;
end $$;

revoke all on function public.admin_save_charges(uuid, jsonb, jsonb, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.admin_save_charges(uuid, jsonb, jsonb, jsonb, jsonb, jsonb) to authenticated;

insert into public.applied_migrations (filename) values ('20261225000100_admin_charges.sql')
on conflict (filename) do nothing;

commit;
