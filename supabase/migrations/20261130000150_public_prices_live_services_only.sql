-- Phase 3 fix: visitors must not see the prices of services that are not live.
-- The Phase 2 view current_prices listed every service's prices to anyone. It now follows the same rule as the other
-- public views: only services in available_services (active, published, inside their opening window, verified).
-- current_prices_all keeps the full list for the server layer, which quotes draft services when a test ticket is made.
-- Safe to run twice. Wrapped in a transaction.
begin;

create or replace view public.current_prices_all with (security_invoker = false) as
select distinct on (p.service_id, p.price_key)
       p.service_id, p.price_key, p.currency, p.list_price_minor,
       case when p.sale_price_minor is not null and now() >= p.sale_starts_at and now() < p.sale_ends_at
            then p.sale_price_minor else p.list_price_minor end as offer_price_minor,
       (p.sale_price_minor is not null and now() >= p.sale_starts_at and now() < p.sale_ends_at) as on_sale,
       case when now() >= p.sale_starts_at and now() < p.sale_ends_at then p.sale_label end as sale_label,
       case when now() >= p.sale_starts_at and now() < p.sale_ends_at then p.sale_ends_at end as sale_ends_at
  from public.prices p
 where p.effective_from <= now()
 order by p.service_id, p.price_key, p.effective_from desc, p.created_at desc;

revoke all on public.current_prices_all from public, anon, authenticated;

create or replace view public.current_prices with (security_invoker = false) as
select p.*
  from public.current_prices_all p
  join public.available_services a on a.id = p.service_id;

insert into public.applied_migrations (filename) values ('20261130000150_public_prices_live_services_only.sql')
on conflict (filename) do nothing;

commit;
