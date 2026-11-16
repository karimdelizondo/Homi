begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- Refuse to replace the live function unless the complete audited schema is
-- present, RLS is still enabled, and no household-owned dependency was added.
do $preflight$
declare
  missing_tables text;
begin
  select string_agg(expected.table_name, ', ' order by expected.table_name)
    into missing_tables
    from unnest(array[
      'public.households',
      'public.household_members',
      'public.household_invites',
      'public.inventory_items',
      'public.inventory_events',
      'public.purchase_proposals',
      'public.purchase_approvals',
      'public.expense_allocations',
      'public.mock_orders',
      'public.notifications'
    ]::text[]) as expected(table_name)
   where pg_catalog.to_regclass(expected.table_name) is null;

  if missing_tables is not null then
    raise exception 'Household deletion migration stopped; required tables are missing: %', missing_tables
      using errcode = '55000';
  end if;

  if exists (
    select 1
      from unnest(array[
        'public.households',
        'public.household_members',
        'public.household_invites',
        'public.inventory_items',
        'public.inventory_events',
        'public.purchase_proposals',
        'public.purchase_approvals',
        'public.expense_allocations',
        'public.mock_orders',
        'public.notifications'
      ]::text[]) as expected(table_name)
      join pg_catalog.pg_class as rel
        on rel.oid = pg_catalog.to_regclass(expected.table_name)
     where not rel.relrowsecurity
  ) then
    raise exception 'Household deletion migration stopped because RLS is not enabled on every audited table.'
      using errcode = '55000';
  end if;

  if exists (
    with recursive household_tree(relid, path) as (
      select
        pg_catalog.to_regclass('public.households')::oid,
        array[pg_catalog.to_regclass('public.households')::oid]::oid[]
      union all
      select fk.conrelid, tree.path || fk.conrelid
        from household_tree as tree
        join pg_catalog.pg_constraint as fk
          on fk.contype = 'f'
         and fk.confrelid = tree.relid
       where not fk.conrelid = any(tree.path)
    )
    select 1
      from household_tree as tree
      join pg_catalog.pg_class as rel on rel.oid = tree.relid
      join pg_catalog.pg_namespace as ns on ns.oid = rel.relnamespace
     where not exists (
       select 1
         from unnest(array[
           'public.households',
           'public.household_members',
           'public.household_invites',
           'public.inventory_items',
           'public.inventory_events',
           'public.purchase_proposals',
           'public.purchase_approvals',
           'public.expense_allocations',
           'public.mock_orders',
           'public.notifications'
         ]::text[]) as expected(table_name)
        where pg_catalog.to_regclass(expected.table_name) = rel.oid
     )
  ) then
    raise exception 'Household deletion migration stopped because the live foreign-key dependency graph changed.'
      using errcode = '55000';
  end if;

  if exists (
    select 1
      from pg_catalog.pg_attribute as attr
      join pg_catalog.pg_class as rel on rel.oid = attr.attrelid
      join pg_catalog.pg_namespace as ns on ns.oid = rel.relnamespace
     where attr.attnum > 0
       and not attr.attisdropped
       and attr.attname in ('household_id', 'home_id')
       and rel.relkind in ('r', 'p')
       and ns.nspname not like 'pg_%'
       and ns.nspname <> 'information_schema'
       and not (
         ns.nspname = 'public'
         and rel.relname in (
           'household_members',
           'household_invites',
           'inventory_items',
           'inventory_events',
           'purchase_proposals',
           'purchase_approvals',
           'expense_allocations',
           'mock_orders',
           'notifications'
         )
       )
  ) then
    raise exception 'Household deletion migration stopped because an unreviewed household-scoped column exists.'
      using errcode = '55000';
  end if;

  if pg_catalog.to_regclass('public.agent_runs') is not null
     or pg_catalog.to_regclass('public.restock_requests') is not null then
    raise exception 'Household deletion migration stopped because a legacy optional household table still exists.'
      using errcode = '55000';
  end if;
end;
$preflight$;

create or replace function public.homi_delete_household(p_household_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog
set lock_timeout = '5s'
set statement_timeout = '30s'
as $function$
declare
  v_locked_household_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Sign in required.' using errcode = '42501';
  end if;

  if p_household_id is null then
    raise exception 'A household ID is required.' using errcode = '22023';
  end if;

  select household.id
    into v_locked_household_id
    from public.households as household
   where household.id = p_household_id
     and (
       household.owner_id = auth.uid()
       or exists (
         select 1
           from public.household_members as member
          where member.household_id = household.id
            and member.user_id = auth.uid()
            and member.role = 'admin'
       )
     )
   for update of household;

  if not found then
    raise exception 'Household not found or access denied.' using errcode = 'P0002';
  end if;

  -- Guard every household-owned table and every descendant FK before the first
  -- DELETE. Future household data changes must be reviewed before this proceeds.
  if exists (
    with recursive household_tree(relid, path) as (
      select
        pg_catalog.to_regclass('public.households')::oid,
        array[pg_catalog.to_regclass('public.households')::oid]::oid[]
      union all
      select fk.conrelid, tree.path || fk.conrelid
        from household_tree as tree
        join pg_catalog.pg_constraint as fk
          on fk.contype = 'f'
         and fk.confrelid = tree.relid
       where not fk.conrelid = any(tree.path)
    )
    select 1
      from household_tree as tree
      join pg_catalog.pg_class as rel on rel.oid = tree.relid
      join pg_catalog.pg_namespace as ns on ns.oid = rel.relnamespace
     where not exists (
       select 1
         from unnest(array[
           'public.households',
           'public.household_members',
           'public.household_invites',
           'public.inventory_items',
           'public.inventory_events',
           'public.purchase_proposals',
           'public.purchase_approvals',
           'public.expense_allocations',
           'public.mock_orders',
           'public.notifications'
         ]::text[]) as expected(table_name)
        where pg_catalog.to_regclass(expected.table_name) = rel.oid
     )
  ) or exists (
    select 1
      from pg_catalog.pg_attribute as attr
      join pg_catalog.pg_class as rel on rel.oid = attr.attrelid
      join pg_catalog.pg_namespace as ns on ns.oid = rel.relnamespace
     where attr.attnum > 0
       and not attr.attisdropped
       and attr.attname in ('household_id', 'home_id')
       and rel.relkind in ('r', 'p')
       and ns.nspname not like 'pg_%'
       and ns.nspname <> 'information_schema'
       and not (
         ns.nspname = 'public'
         and rel.relname in (
           'household_members',
           'household_invites',
           'inventory_items',
           'inventory_events',
           'purchase_proposals',
           'purchase_approvals',
           'expense_allocations',
           'mock_orders',
           'notifications'
         )
       )
  ) then
    raise exception 'Household data links changed. No data was deleted; review the schema and update this function.'
      using errcode = '55000';
  end if;

  if exists (
    select 1
      from unnest(array[
        'public.households',
        'public.household_members',
        'public.household_invites',
        'public.inventory_items',
        'public.inventory_events',
        'public.purchase_proposals',
        'public.purchase_approvals',
        'public.expense_allocations',
        'public.mock_orders',
        'public.notifications'
      ]::text[]) as expected(table_name)
      join pg_catalog.pg_class as rel
        on rel.oid = pg_catalog.to_regclass(expected.table_name)
     where not rel.relrowsecurity
  ) then
    raise exception 'Row-level security changed. No data was deleted.'
      using errcode = '55000';
  end if;

  if pg_catalog.to_regclass('public.agent_runs') is not null
     or pg_catalog.to_regclass('public.restock_requests') is not null then
    raise exception 'Legacy optional household data needs review. No data was deleted.'
      using errcode = '55000';
  end if;

  if exists (
    select 1
      from (
        select approval.household_id, proposal.household_id as proposal_household_id
          from public.purchase_approvals as approval
          left join public.purchase_proposals as proposal on proposal.id = approval.proposal_id
        union all
        select allocation.household_id, proposal.household_id
          from public.expense_allocations as allocation
          left join public.purchase_proposals as proposal on proposal.id = allocation.proposal_id
        union all
        select order_row.household_id, proposal.household_id
          from public.mock_orders as order_row
          left join public.purchase_proposals as proposal on proposal.id = order_row.proposal_id
      ) as linked_purchase_data
     where (linked_purchase_data.household_id = p_household_id
        or linked_purchase_data.proposal_household_id = p_household_id)
       and linked_purchase_data.household_id is distinct from linked_purchase_data.proposal_household_id
  ) then
    raise exception 'Purchase records are linked across households. No data was deleted.'
      using errcode = '55000';
  end if;

  -- All rows are explicitly limited to this household. Profiles, auth users,
  -- and project-wide AI/Search usage counters are intentionally untouched.
  delete from public.notifications
   where household_id = p_household_id;
  delete from public.purchase_approvals
   where household_id = p_household_id;
  delete from public.expense_allocations
   where household_id = p_household_id;
  delete from public.mock_orders
   where household_id = p_household_id;
  delete from public.purchase_proposals
   where household_id = p_household_id;
  delete from public.household_invites
   where household_id = p_household_id;
  delete from public.inventory_events
   where household_id = p_household_id;
  delete from public.inventory_items
   where household_id = p_household_id;
  delete from public.household_members
   where household_id = p_household_id;
  delete from public.households
   where id = p_household_id;

  if not found then
    raise exception 'Household not found or access denied.' using errcode = 'P0002';
  end if;
end;
$function$;

revoke all on function public.homi_delete_household(uuid) from public, anon, authenticated, service_role;
grant execute on function public.homi_delete_household(uuid) to authenticated;
comment on function public.homi_delete_household(uuid) is
  'Owner/admin-only, atomic deletion of one household and its exclusively owned M1/M3/M4 records. Preserves profiles and global usage counters.';

commit;
