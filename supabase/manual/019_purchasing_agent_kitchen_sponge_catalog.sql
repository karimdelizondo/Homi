-- Add two illustrative sample products for the Purchasing Agent.
-- These are not verified retailer offers, prices, or stock claims.
-- This data-only script does not change household records or inventory.
-- Run manually in the Supabase SQL Editor for Original Homi after review.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

do $preflight$
begin
  if to_regclass('public.homi_agent_sample_products') is null then
    raise exception 'Catalog seed stopped: public.homi_agent_sample_products does not exist.';
  end if;
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public'
       and table_name = 'homi_agent_sample_products'
       and column_name = 'product_type'
  ) then
    raise exception 'Catalog seed stopped: the product_type column is missing.';
  end if;
  if exists (
    select 1 from public.homi_agent_sample_products
     where sku in ('SPG-101', 'SPG-102')
       and (
         (
           sku = 'SPG-101'
           and (
             name is distinct from 'Non-scratch kitchen sponges, 3 pack'
             or brand is distinct from 'Homi Sample'
             or category is distinct from 'cleaning'
             or size is distinct from '3 sponges'
             or product_type is distinct from 'kitchen-sponge'
             or unit_price_cents is distinct from 549
             or stock_status is distinct from 'in_stock'
             or units_per_package is distinct from 3
             or measure_amount is distinct from 3
             or measure_unit is distinct from 'sponge'
             or retailer is distinct from 'Walmart Canada'
             or product_url is distinct from 'https://www.walmart.ca/search?q=kitchen%20sponges'
             or tags is distinct from array['kitchen','non-scratch','illustrative']::text[]
           )
         )
         or (
           sku = 'SPG-102'
           and (
             name is distinct from 'Scrub sponges, 6 pack'
             or brand is distinct from 'Homi Sample'
             or category is distinct from 'cleaning'
             or size is distinct from '6 sponges'
             or product_type is distinct from 'kitchen-sponge'
             or unit_price_cents is distinct from 899
             or stock_status is distinct from 'in_stock'
             or units_per_package is distinct from 6
             or measure_amount is distinct from 6
             or measure_unit is distinct from 'sponge'
             or retailer is distinct from 'Costco Canada'
             or product_url is distinct from 'https://www.costco.ca/CatalogSearch?keyword=kitchen%20sponges'
             or tags is distinct from array['kitchen','scrub','illustrative']::text[]
           )
         )
       )
  ) then
    raise exception 'Catalog seed stopped: a sample SKU is already used for different product details.';
  end if;
end;
$preflight$;

insert into public.homi_agent_sample_products (
  sku, name, brand, category, size, product_type, unit_price_cents,
  stock_status, units_per_package, measure_amount, measure_unit,
  retailer, product_url, tags
) values
  (
    'SPG-101', 'Non-scratch kitchen sponges, 3 pack', 'Homi Sample',
    'cleaning', '3 sponges', 'kitchen-sponge', 549, 'in_stock', 3, 3,
    'sponge', 'Walmart Canada',
    'https://www.walmart.ca/search?q=kitchen%20sponges',
    array['kitchen','non-scratch','illustrative']
  ),
  (
    'SPG-102', 'Scrub sponges, 6 pack', 'Homi Sample',
    'cleaning', '6 sponges', 'kitchen-sponge', 899, 'in_stock', 6, 6,
    'sponge', 'Costco Canada',
    'https://www.costco.ca/CatalogSearch?keyword=kitchen%20sponges',
    array['kitchen','scrub','illustrative']
  )
on conflict (sku) do nothing;

select count(*) = 2
  and bool_and(brand = 'Homi Sample'
    and category = 'cleaning'
    and unit_price_cents in (549, 899)
    and product_type = 'kitchen-sponge'
    and stock_status = 'in_stock'
    and measure_unit = 'sponge'
    and (
      (sku = 'SPG-101' and name = 'Non-scratch kitchen sponges, 3 pack')
      or (sku = 'SPG-102' and name = 'Scrub sponges, 6 pack')
    ))
  as kitchen_sponge_samples_installed
from public.homi_agent_sample_products
where sku in ('SPG-101', 'SPG-102');

commit;
