-- The CV service's draft version carries the workflow from its definition file (patch 0010). Read only.
\set ON_ERROR_STOP on
do $$
declare w jsonb; ids text; logged int;
begin
  select sv.workflow into w
    from public.service_versions sv join public.services s on s.id = sv.service_id
   where s.slug = 'cv-writing' and sv.version_number = 1;
  if w is null then raise exception 'FAIL CVW-a the CV draft version was not found'; end if;
  select string_agg(st ->> 'id', ',' order by ord) into ids from jsonb_array_elements(w -> 'stages') with ordinality as x(st, ord);
  if ids <> 'payment,paid,delivered,revision,completed' then raise exception 'FAIL CVW-b the workflow stages are %', ids; end if;
  raise notice 'PASS CVW-a the CV draft version holds the five-stage workflow in order';

  if (w -> 'stages' -> 1 ->> 'turnaroundWorkingDays')::int <> 2 or w -> 'stages' -> 2 ->> 'timeoutDays' <> 'grace' or w -> 'stages' -> 3 ->> 'includedRevisions' <> 'pricing' then
    raise exception 'FAIL CVW-c the workflow does not carry the promised turnaround, grace period and revision rule';
  end if;
  raise notice 'PASS CVW-b it promises two working days, deletion at the grace period, and the revisions in the price';

  select count(*) into logged from public.applied_migrations where filename in ('20261206000100_workflow_documents_delivery.sql', '20261206000200_cv_workflow.sql');
  if logged <> 2 then raise exception 'FAIL CVW-d both patch 0010 migrations should be logged, found %', logged; end if;
  raise notice 'PASS CVW-c both patch 0010 migrations log themselves';

  -- the grace period the workflow refers to, and the revisions in the price, are the version's own columns and rules
  if not exists (select 1 from public.service_versions sv join public.services s on s.id = sv.service_id
                  where s.slug = 'cv-writing' and sv.grace_days = 14 and sv.delivery_mode = 'attachment' and (sv.pricing_rules ->> 'includedRevisions')::int = 2) then
    raise exception 'FAIL CVW-e the CV version should deliver by attachment with a 14 day grace period and two included revisions';
  end if;
  raise notice 'PASS CVW-d the CV version delivers by attachment, keeps files 14 days and includes two revisions';
end $$;
\echo ALL CV-WORKFLOW TESTS PASSED
