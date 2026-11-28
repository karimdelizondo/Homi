-- Additive single-member removal. Apply only after reviewing in the intended
-- Supabase project; this migration is not run automatically by Homi.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '15s';

do $preflight$
declare
  v_missing_tables text;
begin
  select string_agg(expected.table_name, ', ' order by expected.table_name)
    into v_missing_tables
    from unnest(array[
      'public.households',
      'public.household_members',
      'public.purchase_proposals',
      'public.expense_allocations',
      'public.purchase_contributions',
      'public.mock_orders'
    ]::text[]) as expected(table_name)
   where pg_catalog.to_regclass(expected.table_name) is null;

  if v_missing_tables is not null then
    raise exception 'Member removal migration stopped; required tables are missing: %', v_missing_tables
      using errcode = '55000';
  end if;

  if exists (
    select 1
      from unnest(array[
        'public.households',
        'public.household_members',
        'public.purchase_proposals',
        'public.expense_allocations',
        'public.purchase_contributions',
        'public.mock_orders'
      ]::text[]) as expected(table_name)
      join pg_catalog.pg_class as relation
        on relation.oid = pg_catalog.to_regclass(expected.table_name)
     where not relation.relrowsecurity
  ) then
    raise exception 'Member removal migration stopped because a required table has RLS disabled.'
      using errcode = '55000';
  end if;

  if pg_catalog.has_table_privilege('authenticated', 'public.household_members', 'DELETE') then
    raise exception 'Member removal migration stopped because direct membership deletion is enabled.'
      using errcode = '55000';
  end if;
end;
$preflight$;

create function public.homi_remove_household_member(
  p_household_id uuid,
  p_member_user_id uuid
)
returns void
language plpgsql
security definer
set search_path = pg_catalog
set lock_timeout = '5s'
set statement_timeout = '15s'
as $function$
declare
  v_owner_id uuid;
  v_member_role text;
begin
  if auth.uid() is null then
    raise exception 'Sign in required.' using errcode = '42501';
  end if;
  if p_household_id is null or p_member_user_id is null then
    raise exception 'A household and member are required.' using errcode = '22023';
  end if;

  perform homi_private.require_member(p_household_id, true);

  select household.owner_id
    into v_owner_id
    from public.households as household
   where household.id = p_household_id
   for update;
  if not found then
    raise exception 'Household not found or access denied.' using errcode = 'P0002';
  end if;

  -- Recheck after locking the household so a concurrent membership change
  -- cannot leave a stale administrator authorization in effect.
  perform homi_private.require_member(p_household_id, true);

  -- Serialize against the existing proposal-decision RPC, which locks each
  -- awaiting proposal before creating its household contribution allocations.
  perform proposal.id
    from public.purchase_proposals as proposal
   where proposal.household_id = p_household_id
     and proposal.status = 'awaiting_approval'
   order by proposal.id
   for update;

  if p_member_user_id = auth.uid() or p_member_user_id = v_owner_id then
    raise exception 'Only a regular household member can be removed.' using errcode = '22023';
  end if;

  select member.role
    into v_member_role
    from public.household_members as member
   where member.household_id = p_household_id
     and member.user_id = p_member_user_id
   for update;

  -- Repeating a removal for a member already removed is a safe no-op.
  if not found then
    return;
  end if;
  if v_member_role <> 'member' then
    raise exception 'Only a regular household member can be removed.' using errcode = '22023';
  end if;

  if exists (
    select 1
      from public.expense_allocations as allocation
      join public.purchase_proposals as proposal
        on proposal.id = allocation.proposal_id
       and proposal.household_id = allocation.household_id
     where allocation.household_id = p_household_id
       and allocation.user_id = p_member_user_id
       and allocation.amount_cents > 0
       and proposal.status = 'approved'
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
    raise exception 'This member has an unpaid approved-purchase contribution; resolve it before removal.'
      using errcode = '22023';
  end if;

  -- Remove only the membership edge. Keep the account, profile, expenses,
  -- proposals, inventory, and activity snapshots intact for remaining members.
  delete from public.household_members
   where household_id = p_household_id
     and user_id = p_member_user_id
     and role = 'member';
end;
$function$;

revoke all on function public.homi_remove_household_member(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.homi_remove_household_member(uuid, uuid)
  to authenticated;

comment on function public.homi_remove_household_member(uuid, uuid) is
  'Admin-only, idempotently removes a regular member from one household while preserving the user account and all shared history.';

notify pgrst, 'reload schema';
commit;
