-- Price visibility tests: visitors see prices only for services that are live. One transaction, rolled back.
\set ON_ERROR_STOP on
begin;

do $$
declare
  n int; v_service uuid; v_version uuid; staff_a uuid; staff_b uuid;
begin
  select id into v_service from public.services where slug = 'cv-writing';
  select id into v_version from public.service_versions where service_id = v_service and version_number = 1;

  if has_table_privilege('anon', 'public.current_prices_all', 'select') or has_table_privilege('authenticated', 'public.current_prices_all', 'select') then
    raise exception 'FAIL: a browser-facing role can read the full price list';
  end if;
  if not has_table_privilege('service_role', 'public.current_prices_all', 'select') then
    raise exception 'FAIL: the server layer cannot read the full price list';
  end if;
  raise notice 'PASS PRICE-a only the server layer can read prices of services that are not live';

  select count(*) into n from public.current_prices_all where service_id = v_service;
  if n <> 4 then raise exception 'FAIL: the server layer should see 4 CV prices, saw %', n; end if;

  execute 'set local role anon';
  select count(*) into n from public.current_prices where price_key = 'academic_format';
  execute 'reset role';
  if n <> 0 then raise exception 'FAIL: visitors can see prices of a draft service'; end if;
  raise notice 'PASS PRICE-b visitors cannot see the prices of a draft service';

  -- Take the service live (two different people approve and publish, then it is activated).
  insert into public.staff_users (email, role) values ('approver2@example.test', 'admin') returning id into staff_a;
  insert into public.staff_users (email, role) values ('publisher2@example.test', 'admin') returning id into staff_b;
  update public.service_versions set status = 'approved', approved_by = staff_a where id = v_version;
  update public.service_versions set status = 'published', published_by = staff_b where id = v_version;
  update public.services set status = 'active' where id = v_service;

  execute 'set local role anon';
  select count(*) into n from public.current_prices where price_key = 'academic_format';
  execute 'reset role';
  if n <> 1 then raise exception 'FAIL: visitors should see the price once the service is live, saw %', n; end if;
  raise notice 'PASS PRICE-c the price becomes public when the service goes live';
end $$;

rollback;
do $$ begin raise notice 'ALL PRICE-VISIBILITY TESTS PASSED'; end $$;
