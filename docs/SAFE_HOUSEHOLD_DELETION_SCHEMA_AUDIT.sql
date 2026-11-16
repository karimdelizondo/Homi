-- READ-ONLY preflight for safe household deletion.
-- Run only in the Homi DEVELOPMENT Supabase SQL Editor.
-- This SELECT-only query does not create a test household, call an RPC,
-- change rows, permissions, or schema.
--
-- It reports the live foreign-key dependency tree rooted at households,
-- public household_id/home_id columns (including columns without an FK), and
-- the RLS configuration/policies on every table in that dependency tree.
-- Review any relation not represented in the current migration set before
-- authorizing or applying household-deletion behavior.

with recursive household_tree(relid, depth, path) as (
  select
    to_regclass('public.households')::oid,
    0,
    array[to_regclass('public.households')::oid]::oid[]
  where to_regclass('public.households') is not null
  union all
  select
    fk.conrelid,
    parent.depth + 1,
    parent.path || fk.conrelid
  from household_tree parent
  join pg_catalog.pg_constraint fk
    on fk.contype = 'f'
   and fk.confrelid = parent.relid
  where not fk.conrelid = any(parent.path)
),
dependency_edges as (
  select
    child.depth,
    parent_ns.nspname as parent_schema,
    parent_rel.relname as parent_table,
    child_ns.nspname as child_schema,
    child_rel.relname as child_table,
    fk.conname as constraint_name,
    case fk.confdeltype
      when 'a' then 'NO ACTION'
      when 'r' then 'RESTRICT'
      when 'c' then 'CASCADE'
      when 'n' then 'SET NULL'
      when 'd' then 'SET DEFAULT'
      else fk.confdeltype::text
    end as on_delete,
    pg_catalog.pg_get_constraintdef(fk.oid, true) as definition
  from household_tree child
  join pg_catalog.pg_constraint fk
    on fk.contype = 'f'
   and fk.conrelid = child.relid
   and fk.confrelid = child.path[cardinality(child.path) - 1]
  join pg_catalog.pg_class parent_rel on parent_rel.oid = fk.confrelid
  join pg_catalog.pg_namespace parent_ns on parent_ns.oid = parent_rel.relnamespace
  join pg_catalog.pg_class child_rel on child_rel.oid = fk.conrelid
  join pg_catalog.pg_namespace child_ns on child_ns.oid = child_rel.relnamespace
  where child.depth > 0
)
select
  to_regclass('public.households') is not null as households_table_exists,
  coalesce((
    select jsonb_agg(
      jsonb_build_object(
        'depth', depth,
        'parent', format('%I.%I', parent_schema, parent_table),
        'child', format('%I.%I', child_schema, child_table),
        'constraint', constraint_name,
        'on_delete', on_delete,
        'definition', definition
      )
      order by depth, parent_schema, parent_table, child_schema, child_table, constraint_name
    )
    from dependency_edges
  ), '[]'::jsonb) as household_foreign_key_tree,
  coalesce((
    select jsonb_agg(
      jsonb_build_object(
        'table', format('%I.%I', ns.nspname, rel.relname),
        'column', attr.attname,
        'has_foreign_key_to_households', exists (
          select 1
          from pg_catalog.pg_constraint fk
          where fk.contype = 'f'
            and fk.conrelid = rel.oid
            and fk.confrelid = to_regclass('public.households')::oid
            and attr.attnum = any(fk.conkey)
        )
      )
      order by ns.nspname, rel.relname, attr.attname
    )
    from pg_catalog.pg_attribute attr
    join pg_catalog.pg_class rel on rel.oid = attr.attrelid
    join pg_catalog.pg_namespace ns on ns.oid = rel.relnamespace
    where ns.nspname not like 'pg_%'
      and ns.nspname <> 'information_schema'
      and rel.relkind in ('r', 'p')
      and attr.attnum > 0
      and not attr.attisdropped
      and attr.attname in ('household_id', 'home_id')
  ), '[]'::jsonb) as household_scoped_columns,
  coalesce((
    select jsonb_agg(
      jsonb_build_object(
        'table', format('%I.%I', ns.nspname, rel.relname),
        'rls_enabled', rel.relrowsecurity,
        'rls_forced', rel.relforcerowsecurity,
        'policies', coalesce((
          select jsonb_agg(
            jsonb_build_object(
              'name', policy.policyname,
              'command', policy.cmd,
              'roles', policy.roles,
              'using', policy.qual,
              'with_check', policy.with_check
            )
            order by policy.policyname
          )
          from pg_catalog.pg_policies policy
          where policy.schemaname = ns.nspname
            and policy.tablename = rel.relname
        ), '[]'::jsonb)
      )
      order by tree.depth, ns.nspname, rel.relname
    )
    from household_tree tree
    join pg_catalog.pg_class rel on rel.oid = tree.relid
    join pg_catalog.pg_namespace ns on ns.oid = rel.relnamespace
  ), '[]'::jsonb) as dependent_table_rls,
  coalesce((
    select jsonb_agg(
      jsonb_build_object(
        'table', format('%I.%I', ns.nspname, rel.relname),
        'trigger', trg.tgname,
        'enabled', trg.tgenabled,
        'definition', pg_catalog.pg_get_triggerdef(trg.oid, true),
        'function', trg.tgfoid::regprocedure::text
      )
      order by ns.nspname, rel.relname, trg.tgname
    )
    from household_tree tree
    join pg_catalog.pg_class rel on rel.oid = tree.relid
    join pg_catalog.pg_namespace ns on ns.oid = rel.relnamespace
    join pg_catalog.pg_trigger trg on trg.tgrelid = rel.oid
    where not trg.tgisinternal
  ), '[]'::jsonb) as dependent_table_triggers,
  coalesce((
    select jsonb_agg(
      jsonb_build_object(
        'signature', proc.oid::regprocedure::text,
        'security_definer', proc.prosecdef,
        'authenticated_can_execute', has_function_privilege(
          'authenticated', proc.oid, 'EXECUTE'
        ),
        'definition', pg_catalog.pg_get_functiondef(proc.oid)
      )
      order by proc.proname, proc.oid::regprocedure::text
    )
    from pg_catalog.pg_proc proc
    join pg_catalog.pg_namespace ns on ns.oid = proc.pronamespace
    where ns.nspname = 'public'
      and proc.prokind = 'f'
      and proc.proname like 'homi_%'
      and pg_catalog.pg_get_functiondef(proc.oid) ilike '%household_id%'
  ), '[]'::jsonb) as household_scoped_rpcs;
