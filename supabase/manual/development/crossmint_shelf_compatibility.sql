-- Development-only compatibility table for migration 019.
--
-- This deliberately does NOT install migration 018 automation: there is no
-- cron_runs table, scheduler, timezone column, automation RPC, or service-role
-- write permission. The table exists only because the current 019 migration
-- includes it in its household-deletion/RLS allowlists.
--
-- Apply only to Homi Development, after migrations 016 and 017 and before 019.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '15s';

do $preflight$
begin
  if to_regclass('public.households') is null
    or to_regclass('public.inventory_items') is null
    or to_regprocedure('homi_private.is_member(uuid)') is null then
    raise exception 'Development compatibility step stopped: household membership prerequisites are missing.';
  end if;

  if to_regclass('public.shelf_suggestions') is not null then
    raise exception 'Development compatibility step stopped: shelf_suggestions already exists; review it instead of replacing it.';
  end if;

  if to_regclass('public.homi_agent_crossmint_checkouts') is not null then
    raise exception 'Development compatibility step stopped: migration 019 appears to be installed already.';
  end if;

  if not exists (
    select 1
      from pg_class relation
     where relation.oid = to_regclass('public.inventory_items')
       and relation.relrowsecurity
  ) then
    raise exception 'Development compatibility step stopped: inventory_items must have RLS enabled.';
  end if;

  if not exists (
    select 1
      from pg_constraint constraint_row
     where constraint_row.conrelid = to_regclass('public.inventory_items')
       and constraint_row.contype = 'u'
       and pg_get_constraintdef(constraint_row.oid) = 'UNIQUE (household_id, id)'
  ) then
    raise exception 'Development compatibility step stopped: inventory_items needs UNIQUE (household_id, id).';
  end if;
end;
$preflight$;

create table public.shelf_suggestions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null
    references public.households(id) on delete cascade,
  shelf_item_id uuid not null,
  suggested_quantity numeric(12,3) not null
    check (suggested_quantity > 0),
  status text not null default 'open'
    check (status in ('open', 'converted', 'dismissed', 'expired')),
  created_at timestamptz not null default now(),
  foreign key (household_id, shelf_item_id)
    references public.inventory_items(household_id, id) on delete cascade
);

create index shelf_suggestions_household_status_recent
  on public.shelf_suggestions(household_id, status, created_at desc);

alter table public.shelf_suggestions enable row level security;
create policy shelf_suggestions_member_read
  on public.shelf_suggestions
  for select to authenticated
  using (homi_private.is_member(household_id));

-- Empty, read-only compatibility storage: no browser or service-role writer.
revoke all on public.shelf_suggestions from public, anon, authenticated, service_role;
grant select on public.shelf_suggestions to authenticated;

comment on table public.shelf_suggestions is
  'Development-only empty compatibility table for Crossmint migration 019; automation is not installed.';

notify pgrst, 'reload schema';
commit;

-- Read-only confirmation.
select
  to_regclass('public.shelf_suggestions') is not null as compatibility_table_exists,
  (select relrowsecurity
     from pg_class
    where oid = to_regclass('public.shelf_suggestions')) as rls_enabled,
  has_table_privilege('authenticated', 'public.shelf_suggestions', 'SELECT')
    and not has_table_privilege('authenticated', 'public.shelf_suggestions', 'INSERT')
    and not has_table_privilege('authenticated', 'public.shelf_suggestions', 'UPDATE')
    and not has_table_privilege('service_role', 'public.shelf_suggestions', 'INSERT')
    as read_only_compatibility_access;
