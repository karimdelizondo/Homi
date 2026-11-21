-- Original Homi migration (project ref xutfsypqpznqqclccnot).
-- Simulated purchase recording atomically adds the saved package quantity to
-- household inventory. Stripe Test Mode contributions alone never change stock.
-- No household, profile, purchase, contribution, or inventory rows are deleted.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '15s';

do $preflight$
begin
  if to_regclass('public.purchase_proposals') is null
    or to_regclass('public.mock_orders') is null
    or to_regclass('public.inventory_items') is null
    or to_regclass('public.inventory_events') is null
    or to_regprocedure('homi_private.require_member(uuid,boolean)') is null
    or to_regprocedure('homi_private.log_event(public.inventory_items,text,numeric,uuid,jsonb)') is null
    or to_regprocedure('public.homi_create_purchase_proposal(uuid,uuid,text,text,text,text,text,integer,text,uuid)') is null
    or to_regprocedure('public.homi_record_simulated_purchase(uuid,uuid,uuid)') is null then
    raise exception 'Migration 016 stopped: expected Homi purchase and inventory objects are missing.';
  end if;

  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and (
        (table_name = 'purchase_proposals' and column_name in ('package_count','units_per_package','inventory_unit'))
        or (table_name = 'mock_orders' and column_name in ('inventory_units_added','inventory_unit'))
      )
  ) then
    raise exception 'Migration 016 stopped: one or more inventory-purchase columns already exist.';
  end if;
end;
$preflight$;

alter table public.purchase_proposals
  add column package_count integer not null default 1,
  add column units_per_package integer not null default 1,
  add column inventory_unit text not null default 'units';

update public.purchase_proposals proposal
set inventory_unit = coalesce(item.unit, 'units')
from public.inventory_items item
where item.id = proposal.item_id
  and item.household_id = proposal.household_id;

-- Preserve old proposal totals and statuses. Backfill the package content
-- metadata only; this does not change inventory or previously recorded orders.
update public.purchase_proposals
set units_per_package = case
  when regexp_replace(lower(item_name), '[^a-z0-9]+', '', 'g')
    like any (array['%toiletpaper%','%toilettissue%','%bathroomtissue%'])
    then 12
  else 1
end;

alter table public.purchase_proposals
  add constraint purchase_proposals_package_count_range
    check (package_count between 1 and 100),
  add constraint purchase_proposals_units_per_package_range
    check (units_per_package between 1 and 1000),
  add constraint purchase_proposals_inventory_add_limit
    check (package_count * units_per_package between 1 and 100000),
  add constraint purchase_proposals_total_per_package_cents
    check (estimated_total_cents % package_count = 0);

alter table public.mock_orders
  add column inventory_units_added integer not null default 0,
  add column inventory_unit text,
  add constraint mock_orders_inventory_units_nonnegative
    check (inventory_units_added >= 0),
  add constraint mock_orders_inventory_unit_snapshot
    check (inventory_units_added = 0 or inventory_unit is not null);

create function public.homi_create_purchase_proposal(
  p_household_id uuid,
  p_item_id uuid,
  p_product_title text,
  p_retailer text,
  p_product_url text,
  p_listed_price text,
  p_currency_code text,
  p_estimated_total_cents integer,
  p_estimate_basis text,
  p_package_count integer,
  p_units_per_package integer,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_row public.purchase_proposals;
  v_existing public.purchase_proposals;
  v_actor_name text;
  v_item_name text;
  v_inventory_unit text;
  v_normalized_item_name text;
  v_expected_units integer;
  v_listed_price_text text;
  v_listed_price_cents numeric;
begin
  perform homi_private.require_member(p_household_id);

  if p_package_count is null or p_package_count not between 1 and 100 then
    raise exception 'Choose between 1 and 100 packages.' using errcode = '22023';
  end if;
  if p_units_per_package is null or p_units_per_package not between 1 and 1000
    or p_package_count * p_units_per_package > 100000 then
    raise exception 'Inventory package quantity is outside the allowed range.' using errcode = '22023';
  end if;
  if p_estimated_total_cents is null
    or p_estimated_total_cents not between 1 and 10000000
    or p_estimated_total_cents % p_package_count <> 0 then
    raise exception 'The estimated total must divide evenly across the selected packages.' using errcode = '22023';
  end if;
  if p_idempotency_key is null
    or p_product_title is null or length(btrim(p_product_title)) not between 1 and 240
    or p_retailer is null or length(btrim(p_retailer)) not between 1 and 120
    or p_product_url is null or p_product_url !~ '^https://[^[:space:]]+$'
    or p_estimate_basis not in ('listing_price','household_estimate')
    or (p_estimate_basis = 'listing_price' and (p_currency_code is distinct from 'CAD' or p_listed_price is null))
    or (p_listed_price is not null and length(p_listed_price) > 40)
    or (p_currency_code is not null and p_currency_code not in ('CAD','USD','EUR','GBP')) then
    raise exception 'Invalid purchase proposal details.' using errcode = '22023';
  end if;
  if p_estimate_basis = 'listing_price' then
    v_listed_price_text := regexp_replace(p_listed_price, '[$,[:space:]]', '', 'g');
    if p_currency_code is distinct from 'CAD'
      or p_listed_price is null
      or v_listed_price_text !~ '^[0-9]+(\.[0-9]{1,2})?$' then
      raise exception 'Invalid purchase proposal details.' using errcode = '22023';
    end if;
    v_listed_price_cents := round(v_listed_price_text::numeric * 100);
    if v_listed_price_cents not between 1 and 10000000
      or v_listed_price_cents * p_package_count <> p_estimated_total_cents then
      raise exception 'The listed CAD price must match the estimated total for the selected package count.' using errcode = '22023';
    end if;
  end if;

  select name, unit into v_item_name, v_inventory_unit
  from public.inventory_items
  where id = p_item_id and household_id = p_household_id;
  if not found then
    raise exception 'This inventory item is no longer available. Recreate it before proposing a purchase.' using errcode = '22023';
  end if;

  v_normalized_item_name := regexp_replace(lower(v_item_name), '[^a-z0-9]+', '', 'g');
  v_expected_units := case
    when v_normalized_item_name like any (array['%toiletpaper%','%toilettissue%','%bathroomtissue%']) then 12
    when v_normalized_item_name like '%dishsoap%' then 1
    else null
  end;
  if v_expected_units is not null and p_units_per_package <> v_expected_units then
    raise exception 'Inventory package quantity does not match this household item.' using errcode = '22023';
  end if;

  select display_name into v_actor_name
  from public.profiles where id = auth.uid();
  if v_actor_name is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended('proposal:' || auth.uid()::text || ':' || p_idempotency_key::text, 0)
  );
  select * into v_existing
  from public.purchase_proposals
  where created_by = auth.uid() and idempotency_key = p_idempotency_key;
  if found then
    if v_existing.household_id <> p_household_id
      or v_existing.item_id <> p_item_id
      or v_existing.item_name <> v_item_name
      or v_existing.product_title <> btrim(p_product_title)
      or v_existing.retailer <> btrim(p_retailer)
      or v_existing.product_url <> p_product_url
      or v_existing.listed_price is distinct from p_listed_price
      or v_existing.currency_code is distinct from p_currency_code
      or v_existing.estimated_total_cents <> p_estimated_total_cents
      or v_existing.estimate_basis <> p_estimate_basis
      or v_existing.package_count <> p_package_count
      or v_existing.units_per_package <> p_units_per_package
      or v_existing.inventory_unit <> v_inventory_unit then
      raise exception 'This request key was already used for a different action.' using errcode = '22023';
    end if;
    return to_jsonb(v_existing);
  end if;

  insert into public.purchase_proposals(
    household_id, item_id, item_name, created_by, created_by_name,
    product_title, retailer, product_url, listed_price, currency_code,
    estimated_total_cents, estimate_basis, package_count, units_per_package,
    inventory_unit, idempotency_key
  ) values (
    p_household_id, p_item_id, v_item_name, auth.uid(), v_actor_name,
    btrim(p_product_title), btrim(p_retailer), p_product_url, p_listed_price,
    p_currency_code, p_estimated_total_cents, p_estimate_basis,
    p_package_count, p_units_per_package, v_inventory_unit, p_idempotency_key
  )
  returning * into v_row;
  return to_jsonb(v_row);
end;
$$;

-- Keep the existing API signature working for older clients. Old clients create
-- one package; known products still use the specified inventory units per pack.
create or replace function public.homi_create_purchase_proposal(
  p_household_id uuid,
  p_item_id uuid,
  p_product_title text,
  p_retailer text,
  p_product_url text,
  p_listed_price text,
  p_currency_code text,
  p_estimated_total_cents integer,
  p_estimate_basis text,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_item_name text;
  v_normalized_item_name text;
  v_units_per_package integer;
begin
  perform homi_private.require_member(p_household_id);
  select name into v_item_name
  from public.inventory_items
  where id = p_item_id and household_id = p_household_id;
  if not found then
    raise exception 'This inventory item is no longer available. Recreate it before proposing a purchase.' using errcode = '22023';
  end if;
  v_normalized_item_name := regexp_replace(lower(v_item_name), '[^a-z0-9]+', '', 'g');
  v_units_per_package := case
    when v_normalized_item_name like any (array['%toiletpaper%','%toilettissue%','%bathroomtissue%']) then 12
    else 1
  end;

  return public.homi_create_purchase_proposal(
    p_household_id, p_item_id, p_product_title, p_retailer, p_product_url,
    p_listed_price, p_currency_code, p_estimated_total_cents, p_estimate_basis,
    1, v_units_per_package, p_idempotency_key
  );
end;
$$;

create function public.homi_record_simulated_purchase_and_update_inventory(
  p_household_id uuid,
  p_proposal_id uuid,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_proposal public.purchase_proposals;
  v_order public.mock_orders;
  v_item public.inventory_items;
  v_inventory_delta integer;
  v_receipt_code text;
begin
  perform homi_private.require_member(p_household_id, true);
  if p_idempotency_key is null then
    raise exception 'Request key required.' using errcode = '22023';
  end if;

  select * into v_proposal
  from public.purchase_proposals
  where id = p_proposal_id and household_id = p_household_id
  for update;
  if not found then
    raise exception 'Not found' using errcode = 'P0002';
  end if;

  -- The unique mock order is the exactly-once guard. A retry returns the old
  -- receipt before inventory can be incremented a second time.
  select * into v_order
  from public.mock_orders
  where proposal_id = p_proposal_id;
  if found then
    return to_jsonb(v_order);
  end if;
  if v_proposal.status <> 'approved' then
    raise exception 'Only approved proposals can be recorded as simulated purchases.' using errcode = '22023';
  end if;

  select * into v_item
  from public.inventory_items
  where id = v_proposal.item_id and household_id = p_household_id
  for update;
  if not found then
    raise exception 'This inventory item is no longer available. Recreate it before recording the purchase.' using errcode = '22023';
  end if;
  if v_item.name is distinct from v_proposal.item_name
    or v_item.unit is distinct from v_proposal.inventory_unit then
    raise exception 'The inventory item name or unit changed after this proposal. Create a new proposal before recording it.' using errcode = '22023';
  end if;

  v_inventory_delta := v_proposal.package_count * v_proposal.units_per_package;
  if v_inventory_delta < 1 or v_item.quantity + v_inventory_delta > 100000 then
    raise exception 'This purchase would exceed the maximum inventory quantity.' using errcode = '22023';
  end if;

  update public.inventory_items
  set quantity = quantity + v_inventory_delta,
      running_low = case
        when quantity + v_inventory_delta > low_threshold then false
        else running_low
      end,
      version = version + 1,
      updated_at = clock_timestamp()
  where id = v_item.id and household_id = p_household_id
  returning * into v_item;

  v_receipt_code := 'SIM-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
  insert into public.mock_orders(
    proposal_id, household_id, created_by, receipt_code, total_cents, status,
    idempotency_key, inventory_units_added, inventory_unit
  ) values (
    p_proposal_id, p_household_id, auth.uid(), v_receipt_code,
    v_proposal.estimated_total_cents, 'simulated', p_idempotency_key,
     v_inventory_delta, v_proposal.inventory_unit
  )
  returning * into v_order;

  update public.purchase_proposals
  set status = 'recorded_simulated'
  where id = p_proposal_id and household_id = p_household_id;

  perform homi_private.log_event(
    v_item,
    'updated',
    v_inventory_delta,
    p_idempotency_key,
    jsonb_build_object(
      'source', 'simulated_purchase',
      'proposal_id', p_proposal_id,
      'package_count', v_proposal.package_count,
      'units_per_package', v_proposal.units_per_package,
      'inventory_units_added', v_inventory_delta,
       'inventory_unit', v_proposal.inventory_unit,
      'inventory_item', to_jsonb(v_item)
    )
  );
  return to_jsonb(v_order);
end;
$$;

-- Existing clients continue to call the old name and receive the same safe,
-- atomic inventory update behavior after this migration is installed.
create or replace function public.homi_record_simulated_purchase(
  p_household_id uuid,
  p_proposal_id uuid,
  p_idempotency_key uuid
)
returns jsonb
language sql
security definer
set search_path = pg_catalog
as $$
  select public.homi_record_simulated_purchase_and_update_inventory(
    p_household_id, p_proposal_id, p_idempotency_key
  );
$$;

revoke all on function public.homi_create_purchase_proposal(
  uuid,uuid,text,text,text,text,text,integer,text,integer,integer,uuid
) from public, anon, authenticated;
grant execute on function public.homi_create_purchase_proposal(
  uuid,uuid,text,text,text,text,text,integer,text,integer,integer,uuid
) to authenticated;

revoke all on function public.homi_record_simulated_purchase_and_update_inventory(uuid,uuid,uuid)
  from public, anon, authenticated;
grant execute on function public.homi_record_simulated_purchase_and_update_inventory(uuid,uuid,uuid)
  to authenticated;

notify pgrst, 'reload schema';
commit;

-- Read-only checks. These do not modify rows or security settings.
select
  exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='purchase_proposals'
      and column_name='package_count'
  ) as package_count_installed,
  exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='purchase_proposals'
      and column_name='units_per_package'
  ) as units_per_package_installed,
  exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='mock_orders'
      and column_name='inventory_units_added'
  ) as receipt_inventory_snapshot_installed,
  has_function_privilege(
    'authenticated',
    'public.homi_record_simulated_purchase_and_update_inventory(uuid,uuid,uuid)',
    'EXECUTE'
  ) as authenticated_simulated_purchase_rpc_enabled,
  not has_table_privilege('authenticated','public.inventory_items','UPDATE')
    and not has_table_privilege('authenticated','public.inventory_events','INSERT')
    as direct_inventory_writes_still_blocked,
  (select relrowsecurity from pg_class where oid='public.inventory_items'::regclass)
    as inventory_rls_still_enabled;
