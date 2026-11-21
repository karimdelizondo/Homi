-- M4: allow the authenticated application server to reconcile only the
-- signed-in household member's private Stripe Checkout session IDs.
-- This migration adds a read-only RPC; it does not update or delete data.
begin;

do $preflight$
begin
  if to_regclass('public.purchase_contributions') is null
    or to_regclass('public.purchase_proposals') is null
    or to_regclass('public.household_members') is null
    or to_regclass('public.purchase_contribution_sessions') is null then
    raise exception 'Checkout confirmation requires the existing M1/M3/M4 purchase tables.'
      using errcode = '55000';
  end if;
end;
$preflight$;

create or replace function public.homi_list_user_test_checkout_sessions(
  p_household_id uuid,
  p_user_id uuid,
  p_session_id text,
  p_limit integer
)
returns table (
  contribution_id uuid,
  proposal_id uuid,
  household_id uuid,
  user_id uuid,
  amount_cents integer,
  currency_code text,
  contribution_status text,
  stripe_checkout_session_id text
)
language plpgsql
stable
security definer
set search_path = pg_catalog
as $function$
begin
  if p_household_id is null
    or p_user_id is null
    or p_limit is null
    or p_limit < 1
    or p_limit > 20
    or (
      p_session_id is not null
      and p_session_id !~ '^cs_test_[A-Za-z0-9]+$'
    ) then
    raise exception 'Invalid test Checkout lookup.'
      using errcode = '22023';
  end if;

  -- The API passes the authenticated user ID. Recheck membership inside this
  -- privileged function before returning any private Checkout session ID.
  if not exists (
    select 1
    from public.household_members as member
    where member.household_id = p_household_id
      and member.user_id = p_user_id
  ) then
    return;
  end if;

  return query
  select
    contribution.id,
    contribution.proposal_id,
    proposal.household_id,
    contribution.user_id,
    contribution.amount_cents,
    contribution.currency_code,
    contribution.status,
    checkout.stripe_checkout_session_id
  from public.purchase_contributions as contribution
  join public.purchase_proposals as proposal
    on proposal.id = contribution.proposal_id
  join public.purchase_contribution_sessions as checkout
    on checkout.contribution_id = contribution.id
  where contribution.user_id = p_user_id
    and proposal.household_id = p_household_id
    and proposal.status in ('approved', 'recorded_simulated')
    and (
      (
        p_session_id is null
        and contribution.status = 'pending_test'
      )
      or (
        p_session_id is not null
        and checkout.stripe_checkout_session_id = p_session_id
        and contribution.status in (
          'pending_test', 'paid_test', 'failed_test', 'cancelled_test'
        )
      )
    )
  order by contribution.updated_at desc, contribution.id
  limit case when p_session_id is null then p_limit else 1 end;
end;
$function$;

revoke all on function public.homi_list_user_test_checkout_sessions(uuid,uuid,text,integer)
  from public, anon, authenticated, service_role;
grant execute on function public.homi_list_user_test_checkout_sessions(uuid,uuid,text,integer)
  to service_role;

notify pgrst, 'reload schema';
commit;

-- Read-only installation and privilege checks.
select
  to_regprocedure(
    'public.homi_list_user_test_checkout_sessions(uuid,uuid,text,integer)'
  ) is not null as checkout_session_lookup_installed,
  has_function_privilege(
    'service_role',
    'public.homi_list_user_test_checkout_sessions(uuid,uuid,text,integer)',
    'EXECUTE'
  ) as service_role_can_lookup,
  not has_function_privilege(
    'authenticated',
    'public.homi_list_user_test_checkout_sessions(uuid,uuid,text,integer)',
    'EXECUTE'
  ) as authenticated_direct_lookup_blocked,
  not has_function_privilege(
    'anon',
    'public.homi_list_user_test_checkout_sessions(uuid,uuid,text,integer)',
    'EXECUTE'
  ) as anonymous_lookup_blocked;
