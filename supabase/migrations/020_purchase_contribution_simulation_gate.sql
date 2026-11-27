-- Require every saved, non-zero household share to be confirmed as paid in
-- Stripe Test Mode before a simulated purchase receipt can be inserted.
-- The trigger runs in the same transaction as the inventory update, so a
-- missing/incorrect contribution rolls back the receipt and stock change.
-- This does not enable live payments or contact a retailer.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '15s';

do $preflight$
begin
  if to_regclass('public.purchase_proposals') is null
    or to_regclass('public.expense_allocations') is null
    or to_regclass('public.purchase_contributions') is null
    or to_regclass('public.mock_orders') is null then
    raise exception 'Migration 020 stopped: purchase contribution prerequisites are missing.';
  end if;

  if not exists (
    select 1 from pg_class where oid = 'public.purchase_contributions'::regclass and relrowsecurity
  ) or not exists (
    select 1 from pg_class where oid = 'public.expense_allocations'::regclass and relrowsecurity
  ) or not exists (
    select 1 from pg_class where oid = 'public.mock_orders'::regclass and relrowsecurity
  ) then
    raise exception 'Migration 020 stopped: required purchase tables must have row-level security enabled.';
  end if;

  if has_table_privilege('authenticated', 'public.mock_orders', 'INSERT')
    or has_table_privilege('authenticated', 'public.purchase_contributions', 'INSERT')
    or has_table_privilege('authenticated', 'public.purchase_contributions', 'UPDATE')
    or has_table_privilege('authenticated', 'public.purchase_contributions', 'DELETE') then
    raise exception 'Migration 020 stopped: authenticated users must not write purchase or contribution records directly.';
  end if;

  if to_regprocedure('public.homi_record_simulated_purchase_and_update_inventory(uuid,uuid,uuid)') is null then
    raise exception 'Migration 020 stopped: the inventory-aware simulated purchase function is missing.';
  end if;

  if exists (
    select 1
    from pg_trigger
    where not tgisinternal
      and tgrelid = 'public.mock_orders'::regclass
      and tgname = 'mock_orders_require_paid_contributions'
  ) then
    raise exception 'Migration 020 stopped: the proposed contribution guard already exists.';
  end if;
end;
$preflight$;

create function public.homi_require_paid_purchase_contributions()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_proposal public.purchase_proposals;
  v_allocation_count integer;
  v_allocated_total bigint;
begin
  select * into v_proposal
  from public.purchase_proposals
  where id = new.proposal_id
  for update;

  if not found
    or v_proposal.household_id is distinct from new.household_id
    or v_proposal.status <> 'approved' then
    raise exception 'Only an approved proposal can be recorded as a simulated purchase.'
      using errcode = '22023';
  end if;

  select count(*), coalesce(sum(allocation.amount_cents), 0)
    into v_allocation_count, v_allocated_total
  from public.expense_allocations as allocation
  where allocation.proposal_id = new.proposal_id
    and allocation.household_id = new.household_id;

  if v_allocation_count < 1
    or v_allocation_count > 5
    or v_allocated_total <> v_proposal.estimated_total_cents then
    raise exception 'The household contribution split is incomplete; no simulated purchase was recorded.'
      using errcode = '22023';
  end if;

  if exists (
    select 1
    from public.expense_allocations as allocation
    where allocation.proposal_id = new.proposal_id
      and allocation.household_id = new.household_id
      and allocation.amount_cents > 0
      and not exists (
        select 1
        from public.purchase_contributions as contribution
        where contribution.proposal_id = allocation.proposal_id
          and contribution.user_id = allocation.user_id
          and contribution.amount_cents = allocation.amount_cents
          and contribution.currency_code = 'CAD'
          and contribution.status = 'paid_test'
      )
  ) then
    raise exception 'Every household contribution must be paid in Test Mode before recording a simulated purchase.'
      using errcode = '22023';
  end if;

  return new;
end;
$function$;

revoke all on function public.homi_require_paid_purchase_contributions()
  from public, anon, authenticated, service_role;

create trigger mock_orders_require_paid_contributions
before insert on public.mock_orders
for each row
execute function public.homi_require_paid_purchase_contributions();

notify pgrst, 'reload schema';
commit;

-- Read-only installation checks.
select
  to_regprocedure('public.homi_require_paid_purchase_contributions()') is not null
    as contribution_guard_function_installed,
  exists (
    select 1 from pg_trigger
    where tgrelid = 'public.mock_orders'::regclass
      and tgname = 'mock_orders_require_paid_contributions'
      and not tgisinternal
  ) as contribution_guard_trigger_installed,
  not has_function_privilege(
    'authenticated',
    'public.homi_require_paid_purchase_contributions()',
    'EXECUTE'
  ) as authenticated_cannot_call_guard_directly,
  not has_function_privilege(
    'anon',
    'public.homi_require_paid_purchase_contributions()',
    'EXECUTE'
  ) as anonymous_cannot_call_guard_directly;
