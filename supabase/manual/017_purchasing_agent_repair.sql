-- Manual recovery for a partially installed Purchasing Agent migration 017.
-- This script only fills the missing pieces identified by the read-only audit.
-- It does not drop tables, delete household data, change current quantities,
-- recreate Agent tables, or contact a retailer/payment service.
-- Review before running in the same Supabase project that produced the audit.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

do $preflight$
begin
  if to_regclass('public.inventory_items') is null
    or to_regclass('public.expense_allocations') is null
    or to_regclass('public.homi_agent_requests') is null
    or to_regclass('public.homi_agent_preferences') is null
    or to_regclass('public.homi_agent_sample_products') is null
    or to_regclass('public.homi_agent_limits') is null
    or to_regclass('public.homi_agent_proposals') is null
    or to_regclass('public.homi_agent_proposal_lines') is null
    or to_regclass('public.homi_agent_authorizations') is null
    or to_regclass('public.homi_agent_orders') is null
    or to_regclass('public.homi_agent_audit') is null
    or to_regclass('homi_private.homi_agent_action_context') is null then
    raise exception 'Repair stopped: expected Purchasing Agent tables are missing.';
  end if;

  if exists (
    select 1
    from unnest(array[
      'public.homi_agent_requests',
      'public.homi_agent_preferences',
      'public.homi_agent_sample_products',
      'public.homi_agent_limits',
      'public.homi_agent_proposals',
      'public.homi_agent_proposal_lines',
      'public.homi_agent_authorizations',
      'public.homi_agent_orders',
      'public.homi_agent_audit',
      'homi_private.homi_agent_action_context'
    ]::text[]) relation_name
    join pg_class relation_row on relation_row.oid=to_regclass(relation_name)
    where not relation_row.relrowsecurity
  ) then
    raise exception 'Repair stopped: RLS is not enabled on an Agent table.';
  end if;

  if has_table_privilege('authenticated','public.homi_agent_requests','INSERT')
    or has_table_privilege('authenticated','public.homi_agent_proposals','INSERT')
    or has_table_privilege('authenticated','public.homi_agent_authorizations','INSERT')
    or has_table_privilege('authenticated','public.homi_agent_orders','INSERT') then
    raise exception 'Repair stopped: direct authenticated Agent writes are not blocked.';
  end if;

  if (select count(*) from public.homi_agent_sample_products)<>42 then
    raise exception 'Repair stopped: the sample catalog does not contain the expected 42 rows.';
  end if;

  if exists (
    select 1
    from (values
      ('public.homi_agent_sample_products','sku'),
      ('public.homi_agent_sample_products','name'),
      ('public.homi_agent_sample_products','size'),
      ('public.homi_agent_sample_products','units_per_package'),
    ) expected(table_name,column_name)
    where not exists (
      select 1
      from pg_attribute attribute
      where attribute.attrelid=to_regclass(expected.table_name)
        and attribute.attname=expected.column_name
        and attribute.attnum>0
        and not attribute.attisdropped
    )
  ) then
    raise exception 'Repair stopped: the sample catalog is missing expected columns.';
  end if;
end;
$preflight$;

-- The existing 42-row sample catalog predates these metadata columns.
alter table public.homi_agent_sample_products
  add column if not exists product_type text,
  add column if not exists measure_amount numeric(12,3),
  add column if not exists measure_unit text;

-- Add the optional replenishment target. Existing stock quantities are never
-- changed; only this new field is initialized from the item's reorder threshold.
alter table public.inventory_items
  add column if not exists par_level numeric(12,3);
update public.inventory_items
   set par_level=least(100000,greatest(low_threshold*2,low_threshold+1))
 where par_level is null;
alter table public.inventory_items
  alter column par_level set not null;

do $constraint$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid='public.inventory_items'::regclass
       and conname='inventory_items_par_level_range'
  ) then
    alter table public.inventory_items
      add constraint inventory_items_par_level_range
      check (par_level between 0 and 100000);
  end if;
end;
$constraint$;

create or replace function homi_private.homi_inventory_par_level_default()
returns trigger language plpgsql set search_path = pg_catalog as $$
begin
  if new.par_level is null then
    new.par_level:=least(100000,greatest(new.low_threshold*2,new.low_threshold+1));
  end if;
  return new;
end;
$$;

do $trigger$
begin
  if not exists (
    select 1 from pg_trigger
     where tgrelid='public.inventory_items'::regclass
       and tgname='inventory_items_par_level_default'
       and not tgisinternal
  ) then
    create trigger inventory_items_par_level_default
    before insert or update on public.inventory_items
    for each row execute function homi_private.homi_inventory_par_level_default();
  end if;
end;
$trigger$;

-- Normalize only the illustrative sample catalog created by migration 017.
-- These rows are not retailer-verified prices or household inventory.
create or replace function homi_private.homi_agent_product_type(p_name text)
returns text language sql immutable set search_path = pg_catalog as $$
  select case
    when lower(p_name) ~ '(toilet[[:space:]-]*(paper|tissue|rolls?)|bathroom[[:space:]-]*tissue)' then 'toilet-paper'
    when lower(p_name) ~ 'paper[[:space:]-]*towels?' then 'paper-towel'
    when lower(p_name) ~ '(dish[[:space:]-]*soap|dishwashing[[:space:]-]*liquid|dish[[:space:]-]*detergent)' then 'dish-soap'
    when lower(p_name) like '%baby laundry detergent%' then 'baby-laundry-detergent'
    when lower(p_name) ~ '(laundry[[:space:]-]*detergent|washing[[:space:]-]*detergent)' then 'laundry-detergent'
    when lower(p_name) ~ '(hand[[:space:]-]*(soap|wash))' then 'hand-soap'
    when lower(p_name) ~ '(facial|face)[[:space:]-]*tissues?' then 'facial-tissue'
    when lower(p_name) like '%rice%' then 'rice'
    when lower(p_name) like '%pasta%' then 'pasta'
    when lower(p_name) like '%oats%' then 'oats'
    when lower(p_name) like '%chickpea%' then 'chickpeas'
    when lower(p_name) like '%passata%' then 'tomato-passata'
    when lower(p_name) like '%peanut butter%' then 'peanut-butter'
    when lower(p_name) like '%broth%' then 'broth'
    when lower(p_name) like '%baby shampoo%' then 'baby-shampoo'
    when lower(p_name) like '%shampoo%' then 'shampoo'
    when lower(p_name) like '%toothpaste%' then 'toothpaste'
    when lower(p_name) like '%dental floss%' then 'dental-floss'
    when lower(p_name) like '%body wash%' then 'body-wash'
    when lower(p_name) like '%cotton swab%' then 'cotton-swabs'
    when lower(p_name) like '%sanitizer%' then 'hand-sanitizer'
    when lower(p_name) like '%dog food%' then 'dog-food'
    when lower(p_name) like '%cat food%' then 'cat-food'
    when lower(p_name) like '%cat litter%' then 'cat-litter'
    when lower(p_name) like '%waste bag%' then 'dog-waste-bags'
    when lower(p_name) like '%floor cleaner%' then 'pet-floor-cleaner'
    when lower(p_name) like '%cat treat%' then 'cat-treats'
    when lower(p_name) like '%dog%treat%' then 'dog-treats'
    when lower(p_name) like '%baby wipe%' then 'baby-wipes'
    when lower(p_name) like '%diaper%' and lower(p_name) not like '%cream%' then 'diapers'
    when lower(p_name) like '%baby wash%' then 'baby-wash'
    when lower(p_name) like '%diaper cream%' then 'diaper-cream'
    when lower(p_name) like '%baby tissue%' then 'baby-tissue'
    when lower(p_name) like '%baby shampoo%' then 'baby-shampoo'
    when lower(p_name) like '%all-purpose cleaner%' then 'all-purpose-cleaner'
    when lower(p_name) like '%bathroom cleaner%' then 'bathroom-cleaner'
    when lower(p_name) like '%cleaning cloth%' then 'cleaning-cloth'
    when lower(p_name) like '%napkin%' then 'napkins'
    else regexp_replace(trim(lower(p_name)),'[^a-z0-9]+','-','g')
  end
$$;
update public.homi_agent_sample_products
   set product_type=homi_private.homi_agent_product_type(name)
 where product_type is distinct from homi_private.homi_agent_product_type(name);
alter table public.homi_agent_sample_products
  alter column product_type set not null;

update public.homi_agent_sample_products
   set units_per_package = case sku
     when 'PAP-001' then 12
     when 'PAP-002' then 6
     when 'PAP-003' then 6
     when 'PAP-004' then 200
     when 'PAP-005' then 24
     when 'PAP-006' then 3
     when 'PAP-007' then 8
     when 'BAB-001' then 80
     when 'BAB-002' then 32
     when 'BAB-006' then 4
     else units_per_package
   end
 where sku in (
   'PAP-001','PAP-002','PAP-003','PAP-004','PAP-005','PAP-006','PAP-007',
   'BAB-001','BAB-002','BAB-006'
 );

with parsed as (
  select sku,regexp_match(size,'^([0-9]+([.][0-9]+)?)[[:space:]]*([[:alpha:]]+)$') as parts
    from public.homi_agent_sample_products
)
update public.homi_agent_sample_products product
   set measure_amount=case lower(parsed.parts[3])
         when 'l' then parsed.parts[1]::numeric*1000
         when 'kg' then parsed.parts[1]::numeric*1000
         else parsed.parts[1]::numeric
       end,
       measure_unit=case lower(parsed.parts[3])
         when 'ml' then 'mL'
         when 'l' then 'mL'
         when 'g' then 'g'
         when 'kg' then 'g'
         when 'roll' then 'roll'
         when 'rolls' then 'roll'
         when 'cloth' then 'cloth'
         when 'cloths' then 'cloth'
         when 'count' then 'count'
         when 'bag' then 'bag'
         when 'bags' then 'bag'
         when 'box' then 'box'
         when 'boxes' then 'box'
         when 'wipe' then 'wipe'
         when 'wipes' then 'wipe'
         when 'm' then 'm'
         when 'unit' then 'unit'
         when 'units' then 'unit'
         else null
       end
  from parsed
 where product.sku=parsed.sku and parsed.parts is not null;

create or replace function public.homi_create_item(
  p_household_id uuid,p_name text,p_category text,p_quantity numeric,
  p_unit text,p_low_threshold numeric,p_running_low boolean,
  p_idempotency_key uuid,p_par_level numeric
)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_item public.inventory_items;
  v_event public.inventory_events;
  v_result jsonb;
  v_saved_par_level numeric;
begin
  perform homi_private.require_member(p_household_id);
  perform homi_private.validate_item(p_name,p_category,p_quantity,p_unit,p_low_threshold);
  if p_idempotency_key is null or p_par_level is null or p_par_level<0 or p_par_level>100000 then
    raise exception 'A valid request key and restock target are required.' using errcode='22023';
  end if;
  if round(p_par_level,3)<>p_par_level then
    raise exception 'Use no more than three decimal places.' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_idempotency_key::text,0));
  select * into v_event from public.inventory_events
   where actor_id=auth.uid() and idempotency_key=p_idempotency_key;
  if found then
    v_saved_par_level:=coalesce(
      (v_event.result_snapshot->>'par_level')::numeric,
      least(100000,greatest(
        (v_event.result_snapshot->>'low_threshold')::numeric*2,
        (v_event.result_snapshot->>'low_threshold')::numeric+1
      ))
    );
    if v_event.event_type<>'created' or v_event.household_id<>p_household_id
      or v_event.result_snapshot is null
      or v_event.result_snapshot->>'name' is distinct from btrim(p_name)
      or v_event.result_snapshot->>'category' is distinct from p_category
      or (v_event.result_snapshot->>'quantity')::numeric is distinct from p_quantity
      or v_event.result_snapshot->>'unit' is distinct from btrim(p_unit)
      or (v_event.result_snapshot->>'low_threshold')::numeric is distinct from p_low_threshold
      or (v_event.result_snapshot->>'running_low')::boolean is distinct from coalesce(p_running_low,false)
      or v_saved_par_level is distinct from p_par_level
    then
      raise exception 'This request key was already used for a different action.' using errcode='22023';
    end if;
    return v_event.result_snapshot;
  end if;
  perform 1 from public.households where id=p_household_id for update;
  if (select count(*) from public.inventory_items where household_id=p_household_id)>=200 then
    raise exception 'A household can contain at most 200 inventory items.' using errcode='22023';
  end if;
  insert into public.inventory_items(
    name,household_id,category,quantity,unit,low_threshold,par_level,running_low
  ) values (
    btrim(p_name),p_household_id,p_category,p_quantity,btrim(p_unit),p_low_threshold,
    p_par_level,coalesce(p_running_low,false)
  ) returning * into v_item;
  v_result:=to_jsonb(v_item);
  perform homi_private.log_event(v_item,'created',v_item.quantity,p_idempotency_key,v_result);
  return v_result;
end;
$$;

create or replace function public.homi_update_item(
  p_household_id uuid,p_item_id uuid,p_name text,p_category text,
  p_quantity numeric,p_unit text,p_low_threshold numeric,p_running_low boolean,
  p_version integer,p_par_level numeric
)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare v_old public.inventory_items; v_item public.inventory_items;
begin
  perform homi_private.require_member(p_household_id);
  perform homi_private.validate_item(p_name,p_category,p_quantity,p_unit,p_low_threshold);
  if p_par_level is null or p_par_level<0 or p_par_level>100000
    or round(p_par_level,3)<>p_par_level then
    raise exception 'Enter a valid restock target with no more than three decimal places.' using errcode='22023';
  end if;
  select * into v_old from public.inventory_items
   where id=p_item_id and household_id=p_household_id for update;
  if not found then raise exception 'Not found' using errcode='P0002'; end if;
  if p_version is null or v_old.version<>p_version then
    raise exception 'Concurrent edit' using errcode='40001';
  end if;
  update public.inventory_items set
    name=btrim(p_name),category=p_category,quantity=p_quantity,unit=btrim(p_unit),
    low_threshold=p_low_threshold,par_level=p_par_level,
    running_low=coalesce(p_running_low,false),version=version+1,updated_at=now()
   where id=p_item_id and household_id=p_household_id returning * into v_item;
  perform homi_private.log_event(v_item,'updated',v_item.quantity-v_old.quantity);
  return to_jsonb(v_item);
end;
$$;

-- Restore package-to-inventory unit conversion needed by the existing proposal RPC.
create or replace function homi_private.homi_agent_package_units(
  p_measure_amount numeric,p_measure_unit text,p_inventory_unit text,p_fallback integer
)
returns integer language plpgsql immutable set search_path = pg_catalog as $$
declare
  v_measure text:=lower(coalesce(p_measure_unit,''));
  v_unit text:=regexp_replace(lower(btrim(coalesce(p_inventory_unit,''))),'[[:space:]]','','g');
  v_amount numeric:=p_measure_amount;
begin
  if v_amount is null or v_amount<=0 then return greatest(1,p_fallback); end if;
  if v_measure='ml' and v_unit in ('ml','milliliter','milliliters','millilitre','millilitres') then null;
  elsif v_measure='ml' and v_unit in ('l','liter','liters','litre','litres') then v_amount:=v_amount/1000;
  elsif v_measure='g' and v_unit in ('g','gram','grams') then null;
  elsif v_measure='g' and v_unit in ('kg','kilogram','kilograms') then v_amount:=v_amount/1000;
  elsif v_measure='roll' and v_unit in ('roll','rolls') then null;
  elsif v_measure='count' and v_unit in ('count','unit','units','each','item','items') then null;
  elsif v_measure='cloth' and v_unit in ('cloth','cloths') then null;
  elsif v_measure='bag' and v_unit in ('bag','bags') then null;
  elsif v_measure='box' and v_unit in ('box','boxes') then null;
  elsif v_measure='wipe' and v_unit in ('wipe','wipes') then null;
  elsif v_measure='m' and v_unit in ('m','meter','meters','metre','metres') then null;
  elsif v_measure='unit' and v_unit in ('unit','units','each','item','items') then null;
  else return greatest(1,p_fallback);
  end if;
  if v_amount<>trunc(v_amount) or v_amount<1 or v_amount>1000 then
    return greatest(1,p_fallback);
  end if;
  return v_amount::integer;
end;
$$;

-- The existing order procedure already links allocations to this column.
alter table public.expense_allocations
  add column if not exists agent_order_id uuid;
do $allocation_fk$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid='public.expense_allocations'::regclass
       and conname='expense_allocations_agent_order_id_fkey'
  ) then
    alter table public.expense_allocations
      add constraint expense_allocations_agent_order_id_fkey
      foreign key (agent_order_id) references public.homi_agent_orders(id) on delete cascade;
  end if;
end;
$allocation_fk$;
create index if not exists expense_allocations_agent_order
  on public.expense_allocations(agent_order_id) where agent_order_id is not null;

create or replace function public.homi_agent_update_monthly_limit(
  p_household_id uuid,p_monthly_limit_cents integer
)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_limits public.homi_agent_limits;
  v_proposal public.homi_agent_proposals;
  v_old_limit integer;
  v_spent integer;
  v_per_order integer;
  v_over_limit boolean;
  v_warnings text[];
  v_hash text;
begin
  perform homi_private.require_member(p_household_id,true);
  if p_monthly_limit_cents is null or p_monthly_limit_cents<5000
    or p_monthly_limit_cents>30000 or p_monthly_limit_cents%500<>0 then
    raise exception 'The monthly limit must be CA$50 to CA$300 in CA$5 increments.' using errcode='22023';
  end if;
  insert into public.homi_agent_limits(household_id) values(p_household_id)
    on conflict(household_id) do nothing;
  select * into v_limits from public.homi_agent_limits
   where household_id=p_household_id for update;
  v_old_limit:=v_limits.monthly_limit_cents;
  v_per_order:=least(10000,p_monthly_limit_cents);
  if v_limits.month_start<>date_trunc('month',clock_timestamp() at time zone 'UTC')::date then
    v_limits.monthly_spent_cents:=0;
  end if;
  v_spent:=v_limits.monthly_spent_cents;
  update public.homi_agent_limits set
    monthly_limit_cents=p_monthly_limit_cents,
    per_order_cents=v_per_order,
    per_item_cents=2500,
    monthly_spent_cents=v_spent,
    month_start=date_trunc('month',clock_timestamp() at time zone 'UTC')::date,
    updated_at=clock_timestamp()
   where household_id=p_household_id;

  for v_proposal in
    select * from public.homi_agent_proposals
     where household_id=p_household_id
       and status in ('pending_admin_authorization','authorized')
     order by created_at for update
  loop
    v_over_limit:=v_proposal.total_cents>v_per_order
      or v_proposal.total_cents>greatest(0,p_monthly_limit_cents-v_spent);
    if v_over_limit and v_proposal.status='authorized' then
      perform homi_private.homi_agent_invalidate_proposal(v_proposal.id);
      select * into v_proposal from public.homi_agent_proposals
       where id=v_proposal.id for update;
    end if;
    select coalesce(array_agg(warning order by position),'{}'::text[])
      into v_warnings
      from unnest(coalesce(v_proposal.warnings,'{}'::text[]))
        with ordinality existing(warning,position)
     where warning not like 'Current limit check:%';
    if v_over_limit then
      v_warnings:=array_append(v_warnings,
        'Current limit check: this proposal exceeds the household''s current order or remaining monthly limit; it cannot be submitted.');
    end if;
    update public.homi_agent_proposals set
      warnings=v_warnings,
      remaining_monthly_cents=greatest(0,p_monthly_limit_cents-v_spent-v_proposal.total_cents)
     where id=v_proposal.id;
    v_hash:=homi_private.homi_agent_proposal_hash(v_proposal.id);
    update public.homi_agent_proposals set proposal_hash=v_hash
     where id=v_proposal.id;
  end loop;

  if v_old_limit is distinct from p_monthly_limit_cents then
    perform homi_private.homi_agent_audit(
      p_household_id,'monthly_limit_updated',
      'A household administrator changed the monthly simulated purchasing limit.',
      null,null,jsonb_build_object(
        'old_monthly_limit_cents',v_old_limit,
        'new_monthly_limit_cents',p_monthly_limit_cents,
        'effective_per_order_cents',v_per_order,
        'monthly_spent_cents',v_spent
      )
    );
  end if;
  return jsonb_build_object(
    'per_order_cents',v_per_order,
    'monthly_limit_cents',p_monthly_limit_cents,
    'monthly_spent_cents',v_spent,
    'per_item_cents',2500,
    'categories_requiring_approval',v_limits.categories_requiring_approval
  );
end;
$$;

-- Keep database-side execution limited to authenticated RPCs. The private
-- helper cannot be called directly by browser roles.
revoke all on function public.homi_create_item(uuid,text,text,numeric,text,numeric,boolean,uuid,numeric)
  from public,anon,authenticated;
grant execute on function public.homi_create_item(uuid,text,text,numeric,text,numeric,boolean,uuid,numeric)
  to authenticated;
revoke all on function public.homi_update_item(uuid,uuid,text,text,numeric,text,numeric,boolean,integer,numeric)
  from public,anon,authenticated;
grant execute on function public.homi_update_item(uuid,uuid,text,text,numeric,text,numeric,boolean,integer,numeric)
  to authenticated;
revoke all on function public.homi_agent_update_monthly_limit(uuid,integer)
  from public,anon,authenticated;
grant execute on function public.homi_agent_update_monthly_limit(uuid,integer)
  to authenticated;
revoke all on public.homi_agent_requests,public.homi_agent_preferences,
  public.homi_agent_sample_products,public.homi_agent_limits,
  public.homi_agent_proposals,public.homi_agent_proposal_lines,
  public.homi_agent_authorizations,public.homi_agent_orders,
  public.homi_agent_audit
  from public,anon,authenticated;
grant select on public.homi_agent_requests,public.homi_agent_preferences,
  public.homi_agent_sample_products,public.homi_agent_limits,
  public.homi_agent_proposals,public.homi_agent_proposal_lines,
  public.homi_agent_authorizations,public.homi_agent_orders,
  public.homi_agent_audit to authenticated;
revoke all on homi_private.homi_agent_action_context
  from public,anon,authenticated;
revoke all on function homi_private.homi_agent_package_units(numeric,text,text,integer),
  homi_private.homi_inventory_par_level_default(),
  homi_private.homi_agent_product_type(text)
  from public,anon,authenticated;

notify pgrst,'reload schema';
commit;

-- Read-only confirmation of the specific repaired items.
select
  exists (
    select 1 from pg_attribute
     where attrelid='public.inventory_items'::regclass
       and attname='par_level' and attnum>0 and not attisdropped
  ) as par_level_column_installed,
  exists (
    select 1 from pg_attribute
     where attrelid='public.expense_allocations'::regclass
       and attname='agent_order_id' and attnum>0 and not attisdropped
  ) as expense_link_installed,
  to_regprocedure('homi_private.homi_agent_package_units(numeric,text,text,integer)') is not null
    as package_unit_helper_installed,
  to_regprocedure('public.homi_agent_update_monthly_limit(uuid,integer)') is not null
    as monthly_limit_rpc_installed,
  to_regprocedure('public.homi_create_item(uuid,text,text,numeric,text,numeric,boolean,uuid,numeric)') is not null
    as par_level_create_rpc_installed,
  to_regprocedure('public.homi_update_item(uuid,uuid,text,text,numeric,text,numeric,boolean,integer,numeric)') is not null
    as par_level_update_rpc_installed,
  exists (
    select 1 from pg_trigger
     where tgrelid='public.inventory_items'::regclass
       and tgname='inventory_items_par_level_default'
       and tgenabled='O'
       and not tgisinternal
  ) as par_level_default_trigger_enabled,
  exists (
    select 1 from pg_attribute
     where attrelid='public.homi_agent_sample_products'::regclass
       and attname='product_type' and attnotnull
       and attnum>0 and not attisdropped
  ) as sample_product_type_ready,
  exists (
    select 1 from pg_attribute
     where attrelid='public.homi_agent_sample_products'::regclass
       and attname='measure_amount' and attnum>0 and not attisdropped
  ) as sample_measure_amount_ready,
  exists (
    select 1 from pg_attribute
     where attrelid='public.homi_agent_sample_products'::regclass
       and attname='measure_unit' and attnum>0 and not attisdropped
  ) as sample_measure_unit_ready,
  (select count(*)=42 from public.homi_agent_sample_products) as sample_catalog_still_has_42_rows,
  not has_table_privilege('authenticated','public.homi_agent_requests','INSERT')
    and not has_table_privilege('authenticated','public.homi_agent_proposals','INSERT')
    and not has_table_privilege('authenticated','public.homi_agent_authorizations','INSERT')
    and not has_table_privilege('authenticated','public.homi_agent_orders','INSERT')
    as direct_agent_writes_still_blocked,
  has_function_privilege(
    'authenticated','public.homi_agent_update_monthly_limit(uuid,integer)','EXECUTE'
  ) as monthly_limit_rpc_available_to_authenticated;
