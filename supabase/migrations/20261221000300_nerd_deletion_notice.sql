-- NERD draft: the deletion notice was stored as consent text only, so no request could be submitted. Safe to run twice.
begin;

update public.service_translations t
   set messages = t.messages || jsonb_build_object('notice.summary', $n$We use these details and documents only to enrol you on NERD and upload your project. We never ask for your portal password. We email your result to you, then delete your files and request details 7 days after delivery. We keep a minimal business record: reference, service, price, payment status, dates, delivery status and a checksum of each file.$n$)
  from public.service_versions v
  join public.services s on s.id = v.service_id
 where t.service_version_id = v.id and s.slug = 'nerd-enrolment' and v.status = 'draft' and t.language = 'en';

insert into public.applied_migrations (filename) values ('20261221000300_nerd_deletion_notice.sql')
on conflict (filename) do nothing;

commit;
