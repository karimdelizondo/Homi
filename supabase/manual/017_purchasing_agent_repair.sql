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
    or to_regclass('public.homi_agent_sample_products') is null
    or to_regclass('public.homi_agent_limits') is null
    or to_regclass('public.homi_agent_proposals') is null
    or to_regclass('public.homi_agent_proposal_lines') is null
    or to_regclass('public.homi_agent_authorizations') is null
    or to_regclass('public.homi_agent_orders') is null then
    raise exception 'Repair stopped: expected Purchasing Agent tables are missing.';
  end if;

  if exists (
    select 1
    from unnest(array[
      'public.inventory_items',
      'public.expense_allocations',
      'public.homi_agent_sample_products',
      'public.homi_agent_limits',
      'public.homi_agent_proposals',
      'public.homi_agent_proposal_lines',
      'public.homi_agent_authorizations',
      'public.homi_agent_orders'
    ]::text[]) relation_name
    join pg_class relation_row on relation_row.oid=to_regclass(relation_name)
    where not relation_row.relrowsecurity
      and relation_name like 'public.homi_agent_%'
  ) then
    raise exception 'Repair stopped: RLS is not enabled on a Purchasing Agent table.';
  end if;

  if (select count(*) from public.homi_agent_sample_products)<>42 then
    raise exception 'Repair stopped: the sample catalog does not contain the expected 42 rows.';
  end if;

  if exists (
    select 1
    from (values
      ('public.homi_agent_sample_products','units_per_package'),
      ('public.homi_agent_sample_products','product_type'),
      ('public.homi_agent_sample_products','measure_amount'),
      ('public.homi_agent_sample_products','measure_unit')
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
revoke all on function homi_private.homi_agent_package_units(numeric,text,text,integer),
  homi_private.homi_inventory_par_level_default()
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
    as par_level_update_rpc_installed;
