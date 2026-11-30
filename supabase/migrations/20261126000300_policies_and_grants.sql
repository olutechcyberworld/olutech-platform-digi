-- Phase 2, part 3: row-level security for every new table, minimum table privileges, public views.
-- Model: customers see only their own records; staff need two-step verification (aal2) and are limited by role;
-- anything sensitive goes through the server layer (service role), which bypasses these rules by design.

-- ---------------------------------------------------------------------------
-- Helpers used by policies. security definer so they can look across tables without recursive policy checks.
-- ---------------------------------------------------------------------------
create function public.customer_owns_ticket(p_ticket_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.tickets t
                  where t.id = p_ticket_id and t.customer_id = public.current_customer_id())
$$;

-- Admin sees every ticket. An operator sees only tickets assigned to them.
create function public.staff_ticket_access(p_ticket_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select case public.staff_role()
           when 'admin' then true
           when 'operator' then exists (select 1 from public.tickets t
                                         where t.id = p_ticket_id and t.assignee_id = public.staff_id())
           else false end
$$;
revoke all on function public.customer_owns_ticket(uuid), public.staff_ticket_access(uuid) from public, anon;
grant execute on function public.customer_owns_ticket(uuid), public.staff_ticket_access(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Close every new table, then open only what is needed.
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'staff_users', 'service_categories', 'services', 'service_versions', 'service_translations', 'audio_clips',
    'prices', 'app_settings', 'tickets', 'ticket_answers', 'ticket_events', 'acknowledgements', 'documents',
    'secure_links', 'deliveries', 'reminders', 'deletion_tasks', 'payment_methods', 'bank_credits', 'payments',
    'price_lines', 'refunds', 'notification_templates', 'notifications', 'consents', 'audit_log', 'profile_merges']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
end $$;

-- Staff records -------------------------------------------------------------
grant select on public.staff_users to authenticated;
grant insert (email, full_name, role, languages, invited_by) on public.staff_users to authenticated;
grant update (full_name, role, languages, active) on public.staff_users to authenticated;
-- A staff member can read their own record at any assurance level, so the app can ask for the second step.
create policy staff_select_self on public.staff_users for select to authenticated
  using (auth_user_id = auth.uid());
create policy staff_select_admin on public.staff_users for select to authenticated
  using ((select public.staff_role()) = 'admin');
create policy staff_insert_admin on public.staff_users for insert to authenticated
  with check ((select public.staff_role()) = 'admin' and invited_by = (select public.staff_id()));
create policy staff_update_admin on public.staff_users for update to authenticated
  using ((select public.staff_role()) = 'admin') with check ((select public.staff_role()) = 'admin');

-- Catalogue -------------------------------------------------------------------
grant select on public.service_categories, public.services, public.service_versions,
                public.service_translations, public.audio_clips to authenticated;
grant insert, update on public.service_categories, public.services to authenticated;
grant insert, update on public.service_versions, public.service_translations, public.audio_clips to authenticated;
grant delete on public.service_versions, public.service_translations to authenticated;

create policy catalogue_staff_read on public.service_categories for select to authenticated using ((select public.staff_role()) is not null);
create policy catalogue_admin_write_ins on public.service_categories for insert to authenticated with check ((select public.staff_role()) = 'admin');
create policy catalogue_admin_write_upd on public.service_categories for update to authenticated using ((select public.staff_role()) = 'admin') with check ((select public.staff_role()) = 'admin');

create policy services_staff_read on public.services for select to authenticated using ((select public.staff_role()) is not null);
create policy services_admin_ins on public.services for insert to authenticated with check ((select public.staff_role()) = 'admin');
create policy services_admin_upd on public.services for update to authenticated using ((select public.staff_role()) = 'admin') with check ((select public.staff_role()) = 'admin');

create policy versions_staff_read on public.service_versions for select to authenticated using ((select public.staff_role()) is not null);
create policy versions_author_ins on public.service_versions for insert to authenticated
  with check ((select public.staff_role()) in ('admin', 'reviewer') and created_by = (select public.staff_id()));
create policy versions_author_upd on public.service_versions for update to authenticated
  using ((select public.staff_role()) in ('admin', 'reviewer')) with check ((select public.staff_role()) in ('admin', 'reviewer'));
create policy versions_author_del on public.service_versions for delete to authenticated
  using ((select public.staff_role()) in ('admin', 'reviewer'));

create policy translations_staff_read on public.service_translations for select to authenticated using ((select public.staff_role()) is not null);
create policy translations_author_ins on public.service_translations for insert to authenticated with check ((select public.staff_role()) in ('admin', 'reviewer'));
create policy translations_author_upd on public.service_translations for update to authenticated using ((select public.staff_role()) in ('admin', 'reviewer')) with check ((select public.staff_role()) in ('admin', 'reviewer'));
create policy translations_author_del on public.service_translations for delete to authenticated using ((select public.staff_role()) in ('admin', 'reviewer'));

create policy audio_staff_read on public.audio_clips for select to authenticated using ((select public.staff_role()) is not null);
create policy audio_admin_ins on public.audio_clips for insert to authenticated with check ((select public.staff_role()) = 'admin');
create policy audio_admin_upd on public.audio_clips for update to authenticated using ((select public.staff_role()) = 'admin') with check ((select public.staff_role()) = 'admin');

-- Prices and settings (amendment A1). Only admins read the history or add to it; visitors use the current_prices view.
grant select, insert on public.prices to authenticated;
create policy prices_admin_read on public.prices for select to authenticated using ((select public.staff_role()) = 'admin');
create policy prices_admin_ins on public.prices for insert to authenticated
  with check ((select public.staff_role()) = 'admin' and created_by = (select public.staff_id()));

grant select, update (value, updated_by, updated_at) on public.app_settings to authenticated;
create policy settings_admin_read on public.app_settings for select to authenticated using ((select public.staff_role()) = 'admin');
create policy settings_admin_upd on public.app_settings for update to authenticated
  using ((select public.staff_role()) = 'admin') with check ((select public.staff_role()) = 'admin');

-- Tickets -------------------------------------------------------------------
-- Customers cannot create or change tickets directly: the server layer validates and creates them.
grant select on public.tickets to authenticated;
grant update (status, current_stage, assignee_id, hold_until, summary, close_reason, completed_at) on public.tickets to authenticated;
create policy tickets_customer_read on public.tickets for select to authenticated
  using (customer_id = (select public.current_customer_id()));
create policy tickets_staff_read on public.tickets for select to authenticated
  using ((select public.staff_role()) = 'admin'
      or ((select public.staff_role()) = 'operator' and (assignee_id = (select public.staff_id()) or assignee_id is null))
      or ((select public.staff_role()) = 'reviewer' and status = 'in_review'));
create policy tickets_staff_update on public.tickets for update to authenticated
  using ((select public.staff_role()) = 'admin'
      or ((select public.staff_role()) = 'operator' and (assignee_id = (select public.staff_id()) or assignee_id is null)))
  with check ((select public.staff_role()) = 'admin'
      or ((select public.staff_role()) = 'operator' and assignee_id = (select public.staff_id())));

-- Sensitive answers are never readable here, by anyone; non-sensitive answers only by staff with access to the ticket.
grant select on public.ticket_answers to authenticated;
create policy answers_staff_read on public.ticket_answers for select to authenticated
  using (not is_sensitive and (select public.staff_ticket_access(ticket_id)));

grant select, insert on public.ticket_events to authenticated;
create policy events_customer_read on public.ticket_events for select to authenticated
  using (visible_to_customer and (select public.customer_owns_ticket(ticket_id)));
create policy events_staff_read on public.ticket_events for select to authenticated
  using ((select public.staff_ticket_access(ticket_id)));
create policy events_staff_note on public.ticket_events for insert to authenticated
  with check (actor_type = 'staff' and actor_id = (select public.staff_id()) and (select public.staff_ticket_access(ticket_id)));

grant select on public.acknowledgements to authenticated;
create policy acks_customer_read on public.acknowledgements for select to authenticated using ((select public.customer_owns_ticket(ticket_id)));
create policy acks_staff_read on public.acknowledgements for select to authenticated using ((select public.staff_ticket_access(ticket_id)));

-- Money -----------------------------------------------------------------------
grant select, update (config, active, name) on public.payment_methods to authenticated;
create policy methods_admin_read on public.payment_methods for select to authenticated using ((select public.staff_role()) = 'admin');
create policy methods_admin_upd on public.payment_methods for update to authenticated
  using ((select public.staff_role()) = 'admin') with check ((select public.staff_role()) = 'admin');

grant select on public.payments, public.price_lines, public.documents, public.deliveries to authenticated;
create policy payments_customer_read on public.payments for select to authenticated using ((select public.customer_owns_ticket(ticket_id)));
create policy payments_staff_read on public.payments for select to authenticated using ((select public.staff_ticket_access(ticket_id)));
create policy lines_customer_read on public.price_lines for select to authenticated using ((select public.customer_owns_ticket(ticket_id)));
create policy lines_staff_read on public.price_lines for select to authenticated using ((select public.staff_ticket_access(ticket_id)));
create policy documents_customer_read on public.documents for select to authenticated using ((select public.customer_owns_ticket(ticket_id)));
create policy documents_staff_read on public.documents for select to authenticated using ((select public.staff_ticket_access(ticket_id)));
create policy deliveries_customer_read on public.deliveries for select to authenticated using ((select public.customer_owns_ticket(ticket_id)));
create policy deliveries_staff_read on public.deliveries for select to authenticated using ((select public.staff_ticket_access(ticket_id)));

grant select on public.bank_credits, public.refunds, public.reminders to authenticated;
create policy credits_staff_read on public.bank_credits for select to authenticated using ((select public.staff_role()) in ('admin', 'operator'));
create policy refunds_admin_read on public.refunds for select to authenticated using ((select public.staff_role()) = 'admin');
create policy reminders_admin_read on public.reminders for select to authenticated using ((select public.staff_role()) = 'admin');

-- Staff deletion tasks: the assigned person attests; the admin sees all (Section 11).
grant select, update (status, attested_at, notes) on public.deletion_tasks to authenticated;
create policy tasks_read on public.deletion_tasks for select to authenticated
  using ((select public.staff_role()) = 'admin' or assigned_staff_id = (select public.staff_id()));
create policy tasks_attest on public.deletion_tasks for update to authenticated
  using ((select public.staff_role()) = 'admin' or assigned_staff_id = (select public.staff_id()))
  with check ((select public.staff_role()) = 'admin' or assigned_staff_id = (select public.staff_id()));

-- Communication and governance --------------------------------------------------
grant select, insert, update on public.notification_templates to authenticated;
create policy templates_admin_read on public.notification_templates for select to authenticated using ((select public.staff_role()) = 'admin');
create policy templates_admin_ins on public.notification_templates for insert to authenticated with check ((select public.staff_role()) = 'admin');
create policy templates_admin_upd on public.notification_templates for update to authenticated using ((select public.staff_role()) = 'admin') with check ((select public.staff_role()) = 'admin');

grant select on public.notifications, public.consents, public.audit_log, public.profile_merges to authenticated;
create policy notifications_customer_read on public.notifications for select to authenticated using (customer_id = (select public.current_customer_id()));
create policy notifications_admin_read on public.notifications for select to authenticated using ((select public.staff_role()) = 'admin');
create policy consents_customer_read on public.consents for select to authenticated using (customer_id = (select public.current_customer_id()));
create policy consents_admin_read on public.consents for select to authenticated using ((select public.staff_role()) = 'admin');
create policy audit_admin_read on public.audit_log for select to authenticated using ((select public.staff_role()) = 'admin');
create policy merges_admin_read on public.profile_merges for select to authenticated using ((select public.staff_role()) = 'admin');
-- secure_links: no policy and no grant. Only the server layer touches it.

-- Admin and operator may read customer profiles they need (existing customers table, added here) ----------
create policy customers_admin_read on public.customers for select to authenticated using ((select public.staff_role()) = 'admin');
create policy customers_operator_read on public.customers for select to authenticated
  using ((select public.staff_role()) = 'operator' and exists (
           select 1 from public.tickets t where t.customer_id = customers.id and t.assignee_id = (select public.staff_id())));
create policy identities_admin_read on public.customer_identities for select to authenticated using ((select public.staff_role()) = 'admin');

-- Public views: visitors and customers may read these safe projections ------------------------------
revoke all on public.available_services, public.published_service_versions,
              public.published_service_translations, public.current_prices from public;
grant select on public.available_services, public.published_service_versions,
                public.published_service_translations, public.current_prices to anon, authenticated;
