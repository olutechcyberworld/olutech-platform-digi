-- CV service seed tests. One transaction, rolled back at the end.
\set ON_ERROR_STOP on
begin;
update public.app_settings set value = 'true'::jsonb where key = 'require_second_approver'; -- the two-person rule, when switched on

do $$
declare
  n int; v_service uuid; v_version uuid; staff_a uuid; staff_b uuid;
begin
  select id into v_service from public.services where slug = 'cv-writing';
  if v_service is null then raise exception 'FAIL: the cv-writing service was not seeded'; end if;
  if (select status from public.services where id = v_service) <> 'draft' then raise exception 'FAIL: the service must start as a draft'; end if;
  if (select current_version_id from public.services where id = v_service) is not null then raise exception 'FAIL: nothing may be published by the seed'; end if;
  raise notice 'PASS CV-a the CV service exists as an unpublished draft';

  select id into v_version from public.service_versions where service_id = v_service and version_number = 1 and status = 'draft';
  if v_version is null then raise exception 'FAIL: version 1 is missing or not a draft'; end if;
  if (select grace_days from public.service_versions where id = v_version) <> 14 then raise exception 'FAIL: the CV grace period must be 14 days'; end if;
  if (select delivery_mode from public.service_versions where id = v_version) <> 'attachment' then raise exception 'FAIL: CVs are delivered as attachments'; end if;
  raise notice 'PASS CV-b version 1 is a draft with a 14-day grace period and attachment delivery';

  select count(*) into n from public.service_versions v, jsonb_array_elements(v.form_schema -> 'sections') s, jsonb_array_elements(s -> 'fields') f
   where v.id = v_version and f ->> 'key' = 'cv_format' and jsonb_array_length(f -> 'options') = 4;
  if n <> 1 then raise exception 'FAIL: the CV format question must offer four formats'; end if;
  select count(*) into n from public.service_versions v, jsonb_array_elements(v.form_schema -> 'sections') s, jsonb_array_elements(s -> 'fields') f
   where v.id = v_version and f ->> 'key' = 'state_of_origin' and jsonb_array_length(f -> 'options') = 37;
  if n <> 1 then raise exception 'FAIL: the state list must hold 36 states and the FCT'; end if;
  raise notice 'PASS CV-c four CV formats and 37 states of origin are in the form';

  -- Every personal-details question and the referees are flagged sensitive, so they are encrypted before storage.
  select count(*) into n from public.service_versions v, jsonb_array_elements(v.form_schema -> 'sections') s, jsonb_array_elements(s -> 'fields') f
   where v.id = v_version and s ->> 'key' = 'personal_details' and f ->> 'key' <> 'personal_fields'
     and coalesce((f ->> 'sensitive')::boolean, false) is not true;
  if n <> 0 then raise exception 'FAIL: % personal-details questions are not flagged sensitive', n; end if;
  select count(*) into n from public.service_versions v, jsonb_array_elements(v.form_schema -> 'sections') s, jsonb_array_elements(s -> 'fields') f
   where v.id = v_version and f ->> 'key' = 'referees' and (f ->> 'sensitive')::boolean is true;
  if n <> 1 then raise exception 'FAIL: referee details must be flagged sensitive'; end if;
  raise notice 'PASS CV-d personal details and referees are flagged sensitive';

  if (select count(*) from public.service_translations where service_version_id = v_version and language = 'en' and complete = false) <> 1 then
    raise exception 'FAIL: expected one English translation, not yet complete';
  end if;
  begin
    update public.service_translations set complete = true where service_version_id = v_version and language = 'en';
    raise exception 'FAIL: a translation was marked complete without a reviewer';
  exception when check_violation then
    raise notice 'PASS CV-e English text exists and cannot be marked complete without a reviewer';
  end;

  select count(*) into n from public.prices where service_id = v_service and price_key in ('base', 'academic_format', 'cover_letter', 'extra_revision')
     and reason like 'TEST PLACEHOLDER%';
  if n <> 4 then raise exception 'FAIL: expected four placeholder prices, found %', n; end if;
  select count(*) into n from public.current_prices_all where service_id = v_service;
  if n <> 4 then raise exception 'FAIL: current_prices_all should list four prices, found %', n; end if;
  raise notice 'PASS CV-f four placeholder prices are labelled as test amounts';

  -- Publishing needs an approver and a different publisher.
  insert into public.staff_users (email, role) values ('approver@example.test', 'admin') returning id into staff_a;
  insert into public.staff_users (email, role) values ('publisher@example.test', 'admin') returning id into staff_b;
  update public.service_versions set status = 'approved', approved_by = staff_a where id = v_version;
  begin
    update public.service_versions set status = 'published', published_by = staff_a where id = v_version;
    raise exception 'FAIL: one person approved and published the same version';
  exception when raise_exception then
    if sqlerrm like 'FAIL:%' then raise; end if;
    raise notice 'PASS CV-g the approver cannot also publish';
  end;
  update public.service_versions set status = 'published', published_by = staff_b where id = v_version;
  if (select current_version_id from public.services where id = v_service) is distinct from v_version then
    raise exception 'FAIL: publishing did not point the service at the new version';
  end if;
  raise notice 'PASS CV-h two different people can approve and publish, and the service goes live';

  begin
    update public.service_translations set labels = '{}'::jsonb where service_version_id = v_version;
    raise exception 'FAIL: a published translation was edited';
  exception when raise_exception then
    if sqlerrm like 'FAIL:%' then raise; end if;
    raise notice 'PASS CV-i translations of a published version are frozen';
  end;
end $$;

rollback;
do $$ begin raise notice 'ALL CV-SEED TESTS PASSED'; end $$;
