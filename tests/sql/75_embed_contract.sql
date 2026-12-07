-- Schema contract for embedded selects in application code (found in the patch 0008 local test, 5 December 2026).
-- PostgREST resolves `services!...(slug)` from service_versions by foreign key. Two keys join these tables, so the code
-- must name the constraint. This test fails if that constraint is renamed or dropped, or if the ambiguity disappears and
-- the hint becomes stale, so the application and the schema cannot drift apart unnoticed.
do $$
declare n int;
begin
  select count(*) into n from pg_constraint
   where contype = 'f' and conname = 'service_versions_service_id_fkey'
     and conrelid = 'public.service_versions'::regclass and confrelid = 'public.services'::regclass;
  if n <> 1 then raise exception 'FAIL EMB-a the constraint named in the embedded select is missing'; end if;
  raise notice 'PASS EMB-a service_versions_service_id_fkey exists and joins service_versions to services';

  select count(*) into n from pg_constraint
   where contype = 'f'
     and ((conrelid = 'public.service_versions'::regclass and confrelid = 'public.services'::regclass)
       or (conrelid = 'public.services'::regclass and confrelid = 'public.service_versions'::regclass));
  if n <> 2 then raise exception 'FAIL EMB-b expected two foreign keys between services and service_versions, found %', n; end if;
  raise notice 'PASS EMB-b the two tables are linked twice, which is why the embed names its constraint';

  -- The embeds on the request status page have exactly one path each, so they need no hint.
  select count(*) into n from pg_constraint
   where contype = 'f' and ((conrelid = 'public.payments'::regclass and confrelid = 'public.tickets'::regclass)
                         or (conrelid = 'public.tickets'::regclass and confrelid = 'public.payments'::regclass)
                         or (conrelid = 'public.price_lines'::regclass and confrelid = 'public.tickets'::regclass)
                         or (conrelid = 'public.tickets'::regclass and confrelid = 'public.price_lines'::regclass));
  if n <> 2 then raise exception 'FAIL EMB-c payments and price_lines must each have exactly one key to tickets, found % keys', n; end if;
  raise notice 'PASS EMB-c payments and price_lines each join tickets in one way only';

  -- The request status page also embeds documents from tickets (patch 0010).
  select count(*) into n from pg_constraint
   where contype = 'f' and ((conrelid = 'public.documents'::regclass and confrelid = 'public.tickets'::regclass)
                         or (conrelid = 'public.tickets'::regclass and confrelid = 'public.documents'::regclass));
  if n <> 1 then raise exception 'FAIL EMB-d documents must join tickets in exactly one way, found % keys', n; end if;
  raise notice 'PASS EMB-d documents joins tickets in one way only';
end $$;
