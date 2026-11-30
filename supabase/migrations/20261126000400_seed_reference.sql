-- Phase 2, part 4: reference data only. No test data and no services (the first service arrives in phase 3).

insert into public.service_categories (slug, labels, sort_order) values
  ('cvs-and-letters', '{"en": "CVs and letters"}', 10),
  ('document-preparation', '{"en": "Document preparation"}', 20),
  ('guided-registrations', '{"en": "Guided registrations"}', 30);

-- Bank transfer stays inactive until an admin enters the business account details in the admin console.
insert into public.payment_methods (code, kind, name, config, active)
values ('bank_transfer', 'manual', 'Bank transfer', '{}'::jsonb, false);

insert into public.app_settings (key, value, description) values
  ('unpaid_expiry_hours', '72', 'Unpaid requests expire after this many hours.'),
  ('default_grace_days', '7', 'Days files are kept after delivery unless a service version sets its own (1 to 30).'),
  ('hold_max_days', '14', 'Longest a request can stay on hold before it closes.'),
  ('included_revisions_default', '2', 'Revisions included in a price unless a service says otherwise.'),
  ('deletion_reminder_days_before', '[3, 1]', 'Days before deletion when reminder emails are sent.');
