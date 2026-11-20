-- Homi M4: Stripe test-mode contributions only.
-- May be installed in Homi Development and/or original Homi after a read-only
-- preflight confirms the target schema. Never run twice in the same project.
-- Creates no products, live charges, transfers, retailer orders, or inventory updates.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

do $preflight$
begin
  if to_regclass('public.households') is null
    or to_regclass('public.profiles') is null
    or to_regclass('public.household_members') is null
    or to_regclass('public.purchase_proposals') is null
    or to_regclass('public.expense_allocations') is null then
    raise exception 'Stripe test contribution migration stopped; the Homi household and purchase schema is incomplete.'
      using errcode = '55000';
  end if;

  if not exists (
    select 1 from pg_class
    where oid = 'public.households'::regclass and relrowsecurity
  ) or not exists (
    select 1 from pg_class
    where oid = 'public.purchase_proposals'::regclass and relrowsecurity
  ) or not exists (
    select 1 from pg_class
    where oid = 'public.expense_allocations'::regclass and relrowsecurity
  ) then
    raise exception 'Stripe test contribution migration stopped because required Homi tables do not have RLS enabled.'
      using errcode = '55000';
  end if;

  if to_regclass('public.purchase_contributions') is not null
    or to_regclass('public.purchase_contribution_sessions') is not null
    or to_regclass('public.stripe_contribution_events') is not null
    or to_regprocedure('public.homi_start_purchase_contribution(uuid,uuid,uuid)') is not null
    or to_regprocedure('public.homi_attach_purchase_contribution_checkout(uuid,uuid,text,text)') is not null
    or to_regprocedure('public.homi_attach_purchase_contribution_checkout(uuid,uuid,uuid,text,text)') is not null
    or to_regprocedure('public.homi_process_stripe_contribution_event(text,text,boolean,text,uuid,uuid,uuid,uuid,integer,text,text,text,text)') is not null
    or exists (
      select 1 from pg_trigger
      where not tgisinternal
        and tgname in (
          'purchase_proposals_cleanup_test_contributions',
          'purchase_contributions_immutable_fields'
        )
    ) then
    raise exception 'Stripe test contribution migration stopped because one or more proposed object names already exist.'
      using errcode = '55000';
  end if;

  if to_regprocedure('homi_private.require_member(uuid,boolean)') is null
    or to_regprocedure('homi_private.is_member(uuid)') is null then
    raise exception 'Stripe test contribution migration stopped because a Homi membership helper is unavailable.'
      using errcode = '55000';
  end if;
end;
$preflight$;

-- One attempt is tied to a single saved split row. No household_id or foreign
-- key to purchase_proposals is stored here: the existing guarded household
-- deletion RPC rejects unreviewed household links. The proposal-delete trigger
-- below removes contribution records atomically when a proposal is deleted.
create table public.purchase_contributions (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid not null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  amount_cents integer not null check (amount_cents between 50 and 10000000),
  currency_code text not null default 'CAD' check (currency_code = 'CAD'),
  status text not null default 'pending_test'
    check (status in ('pending_test', 'paid_test', 'failed_test', 'cancelled_test')),
  request_idempotency_key uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (proposal_id, user_id, request_idempotency_key)
);
create unique index purchase_contributions_one_pending_per_member
  on public.purchase_contributions(proposal_id, user_id)
  where status = 'pending_test';
create unique index purchase_contributions_one_paid_per_member
  on public.purchase_contributions(proposal_id, user_id)
  where status = 'paid_test';
create index purchase_contributions_proposal_recent
  on public.purchase_contributions(proposal_id, created_at desc);

-- Session URLs and Stripe IDs are bearer-like checkout data: keep them out of
-- the household-readable contribution table and inaccessible to client roles.
create table public.purchase_contribution_sessions (
  contribution_id uuid primary key
    references public.purchase_contributions(id) on delete cascade,
  stripe_checkout_session_id text not null unique
    check (stripe_checkout_session_id ~ '^cs_test_[A-Za-z0-9]+$'),
  checkout_url text not null
    check (checkout_url ~ '^https://checkout\.stripe\.com/[^[:space:]]+$'),
  created_at timestamptz not null default now()
);

-- Retain only minimal event identifiers needed for webhook deduplication.
create table public.stripe_contribution_events (
  event_id text primary key check (event_id ~ '^evt_[A-Za-z0-9]+$'),
  contribution_id uuid not null
    references public.purchase_contributions(id) on delete cascade,
  event_type text not null check (event_type in (
    'checkout.session.completed',
    'checkout.session.async_payment_succeeded',
    'checkout.session.async_payment_failed',
    'checkout.session.expired'
  )),
  received_at timestamptz not null default now()
);

alter table public.purchase_contributions enable row level security;
alter table public.purchase_contribution_sessions enable row level security;
alter table public.stripe_contribution_events enable row level security;

create policy purchase_contributions_household_member_read
  on public.purchase_contributions
  for select to authenticated
  using (
    exists (
      select 1
      from public.purchase_proposals as proposal
      where proposal.id = purchase_contributions.proposal_id
        and homi_private.is_member(proposal.household_id)
    )
  );

revoke all on public.purchase_contributions,
  public.purchase_contribution_sessions,
  public.stripe_contribution_events
  from public, anon, authenticated, service_role;
grant select (
  id, proposal_id, user_id, amount_cents, currency_code, status, created_at, updated_at
) on public.purchase_contributions to authenticated;

create function public.homi_guard_purchase_contribution_update()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $function$
begin
  if new.id is distinct from old.id
    or new.proposal_id is distinct from old.proposal_id
    or new.user_id is distinct from old.user_id
    or new.amount_cents is distinct from old.amount_cents
    or new.currency_code is distinct from old.currency_code
    or new.request_idempotency_key is distinct from old.request_idempotency_key
    or new.created_at is distinct from old.created_at then
    raise exception 'Contribution allocation details are immutable.'
      using errcode = '22023';
  end if;

  if old.status <> 'pending_test'
    or new.status not in ('paid_test', 'failed_test', 'cancelled_test') then
    raise exception 'Only a pending test contribution can receive a verified result.'
      using errcode = '22023';
  end if;
  new.updated_at := clock_timestamp();
  return new;
end;
$function$;
revoke all on function public.homi_guard_purchase_contribution_update()
  from public, anon, authenticated, service_role;
create trigger purchase_contributions_immutable_fields
  before update on public.purchase_contributions
  for each row execute function public.homi_guard_purchase_contribution_update();

create function public.homi_cleanup_purchase_contributions_before_proposal_delete()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $function$
begin
  delete from public.purchase_contributions
  where proposal_id = old.id;
  return old;
end;
$function$;
revoke all on function public.homi_cleanup_purchase_contributions_before_proposal_delete()
  from public, anon, authenticated, service_role;
create trigger purchase_proposals_cleanup_test_contributions
  before delete on public.purchase_proposals
  for each row execute function public.homi_cleanup_purchase_contributions_before_proposal_delete();

create function public.homi_start_purchase_contribution(
  p_household_id uuid,
  p_proposal_id uuid,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_proposal public.purchase_proposals;
  v_attempt public.purchase_contributions;
  v_amount integer;
  v_checkout_url text;
begin
  perform homi_private.require_member(p_household_id);
  if p_proposal_id is null or p_idempotency_key is null then
    raise exception 'A proposal and request key are required.'
      using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended('contribution:' || auth.uid()::text || ':' || p_proposal_id::text, 0)
  );

  select * into v_proposal
  from public.purchase_proposals
  where id = p_proposal_id and household_id = p_household_id
  for share;
  if not found then
    raise exception 'Not found' using errcode = 'P0002';
  end if;
  if v_proposal.status <> 'approved' then
    raise exception 'Only an approved proposal can start a test contribution.'
      using errcode = '22023';
  end if;

  select allocation.amount_cents into v_amount
  from public.expense_allocations as allocation
  where allocation.proposal_id = p_proposal_id
    and allocation.household_id = p_household_id
    and allocation.user_id = auth.uid();
  if not found then
    raise exception 'Not found' using errcode = 'P0002';
  end if;
  if v_amount < 50 then
    raise exception 'This saved share is below Stripe Checkout’s minimum of 50 CAD cents.'
      using errcode = '22023';
  end if;

  select * into v_attempt
  from public.purchase_contributions
  where proposal_id = p_proposal_id
    and user_id = auth.uid()
    and request_idempotency_key = p_idempotency_key;
  if found then
    if v_attempt.amount_cents <> v_amount then
      raise exception 'The saved allocation changed; this request cannot be reused.'
        using errcode = '22023';
    end if;
  else
    select * into v_attempt
    from public.purchase_contributions
    where proposal_id = p_proposal_id
      and user_id = auth.uid()
      and status in ('paid_test', 'pending_test')
    order by created_at desc
    limit 1;

    if not found then
      insert into public.purchase_contributions(
        proposal_id, user_id, amount_cents, request_idempotency_key
      ) values (
        p_proposal_id, auth.uid(), v_amount, p_idempotency_key
      )
      returning * into v_attempt;
    end if;
  end if;

  if v_attempt.amount_cents <> v_amount then
    raise exception 'The saved allocation changed; this request cannot be reused.'
      using errcode = '22023';
  end if;

  select checkout.checkout_url into v_checkout_url
  from public.purchase_contribution_sessions as checkout
  where checkout.contribution_id = v_attempt.id;

  return jsonb_build_object(
    'id', v_attempt.id,
    'proposal_id', v_attempt.proposal_id,
    'user_id', v_attempt.user_id,
    'amount_cents', v_attempt.amount_cents,
    'currency_code', v_attempt.currency_code,
    'status', v_attempt.status,
    'checkout_url', v_checkout_url
  );
end;
$function$;

create function public.homi_attach_purchase_contribution_checkout(
  p_household_id uuid,
  p_contribution_id uuid,
  p_user_id uuid,
  p_session_id text,
  p_checkout_url text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_attempt public.purchase_contributions;
  v_existing public.purchase_contribution_sessions;
begin
  if p_contribution_id is null
    or p_user_id is null
    or p_session_id is null
    or p_session_id !~ '^cs_test_[A-Za-z0-9]+$'
    or p_checkout_url is null
    or p_checkout_url !~ '^https://checkout\.stripe\.com/[^[:space:]]+$' then
    raise exception 'Stripe returned an invalid test Checkout link.'
      using errcode = '22023';
  end if;

  select contribution.* into v_attempt
  from public.purchase_contributions as contribution
  join public.purchase_proposals as proposal
    on proposal.id = contribution.proposal_id
  where contribution.id = p_contribution_id
    and contribution.user_id = p_user_id
    and proposal.household_id = p_household_id
    and proposal.status in ('approved', 'recorded_simulated')
    and contribution.status = 'pending_test'
  for update of contribution;
  if not found then
    raise exception 'This contribution is not available to your account.'
      using errcode = '42501';
  end if;

  select * into v_existing
  from public.purchase_contribution_sessions
  where contribution_id = v_attempt.id
     or stripe_checkout_session_id = p_session_id
  for update;
  if found then
    if v_existing.contribution_id <> v_attempt.id
      or v_existing.stripe_checkout_session_id <> p_session_id
      or v_existing.checkout_url <> p_checkout_url then
      raise exception 'A different Checkout session is already attached.'
        using errcode = '22023';
    end if;
  else
    insert into public.purchase_contribution_sessions(
      contribution_id, stripe_checkout_session_id, checkout_url
    ) values (
      v_attempt.id, p_session_id, p_checkout_url
    );
  end if;

  return jsonb_build_object(
    'id', v_attempt.id,
    'proposal_id', v_attempt.proposal_id,
    'user_id', v_attempt.user_id,
    'amount_cents', v_attempt.amount_cents,
    'currency_code', v_attempt.currency_code,
    'status', v_attempt.status,
    'checkout_url', p_checkout_url
  );
end;
$function$;

create function public.homi_process_stripe_contribution_event(
  p_event_id text,
  p_event_type text,
  p_livemode boolean,
  p_session_id text,
  p_contribution_id uuid,
  p_proposal_id uuid,
  p_household_id uuid,
  p_user_id uuid,
  p_amount_total integer,
  p_currency text,
  p_mode text,
  p_payment_status text,
  p_session_status text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_row record;
  v_existing_event public.stripe_contribution_events;
  v_new_event_id text;
  v_next_status text;
begin
  if p_livemode is distinct from false then
    raise exception 'Live-mode Stripe events are not accepted.'
      using errcode = '42501';
  end if;
  if p_event_id is null or p_event_id !~ '^evt_[A-Za-z0-9]+$'
    or p_event_type is null
    or p_event_type not in (
      'checkout.session.completed',
      'checkout.session.async_payment_succeeded',
      'checkout.session.async_payment_failed',
      'checkout.session.expired'
    )
    or p_session_id is null or p_session_id !~ '^cs_test_[A-Za-z0-9]+$'
    or p_contribution_id is null or p_proposal_id is null
    or p_household_id is null or p_user_id is null
    or p_amount_total is null or p_mode is distinct from 'payment'
    or lower(coalesce(p_currency, '')) <> 'cad' then
    raise exception 'The Stripe test event does not match a saved contribution.'
      using errcode = '22023';
  end if;

  select contribution.id, contribution.proposal_id, contribution.user_id,
    contribution.amount_cents, contribution.currency_code, contribution.status,
    proposal.household_id, proposal.status as proposal_status,
    allocation.amount_cents as allocated_amount,
    checkout.stripe_checkout_session_id
  into v_row
  from public.purchase_contributions as contribution
  join public.purchase_proposals as proposal
    on proposal.id = contribution.proposal_id
  join public.expense_allocations as allocation
    on allocation.proposal_id = contribution.proposal_id
   and allocation.household_id = proposal.household_id
   and allocation.user_id = contribution.user_id
  join public.purchase_contribution_sessions as checkout
    on checkout.contribution_id = contribution.id
  where contribution.id = p_contribution_id
  for update of contribution;
  if not found then
    raise exception 'The Stripe session has no saved contribution.'
      using errcode = 'P0002';
  end if;

  if v_row.proposal_id <> p_proposal_id
    or v_row.household_id <> p_household_id
    or v_row.user_id <> p_user_id
    or v_row.amount_cents <> p_amount_total
    or v_row.allocated_amount <> v_row.amount_cents
    or v_row.stripe_checkout_session_id <> p_session_id
    or v_row.proposal_status not in ('approved', 'recorded_simulated') then
    raise exception 'The Stripe session does not match its approved CAD allocation.'
      using errcode = '22023';
  end if;

  if p_event_type in (
    'checkout.session.completed',
    'checkout.session.async_payment_succeeded'
  ) and (
    p_payment_status is null
    or p_payment_status not in ('paid', 'unpaid')
  ) then
    raise exception 'The Stripe Checkout payment status is invalid.'
      using errcode = '22023';
  end if;
  if p_event_type = 'checkout.session.async_payment_failed'
    and p_payment_status is distinct from 'unpaid' then
    raise exception 'The Stripe Checkout failure status is invalid.'
      using errcode = '22023';
  end if;
  if p_event_type in (
    'checkout.session.completed',
    'checkout.session.async_payment_succeeded',
    'checkout.session.async_payment_failed'
  ) and p_session_status is distinct from 'complete' then
    raise exception 'The Stripe Checkout session is not complete.'
      using errcode = '22023';
  end if;
  if p_event_type = 'checkout.session.expired'
    and p_session_status is distinct from 'expired' then
    raise exception 'The Stripe Checkout session is not expired.'
      using errcode = '22023';
  end if;

  insert into public.stripe_contribution_events(event_id, contribution_id, event_type)
  values (p_event_id, p_contribution_id, p_event_type)
  on conflict (event_id) do nothing
  returning event_id into v_new_event_id;
  if not found then
    select * into v_existing_event
    from public.stripe_contribution_events
    where event_id = p_event_id;
    if v_existing_event.contribution_id <> p_contribution_id
      or v_existing_event.event_type <> p_event_type then
      raise exception 'The Stripe event ID is already linked to a different contribution.'
        using errcode = '22023';
    end if;
    return jsonb_build_object(
      'duplicate', true,
      'status', v_row.status
    );
  end if;

  v_next_status := case
    when p_event_type in (
      'checkout.session.completed',
      'checkout.session.async_payment_succeeded'
    ) and p_payment_status = 'paid' then 'paid_test'
    when p_event_type = 'checkout.session.async_payment_failed' then 'failed_test'
    when p_event_type = 'checkout.session.expired' then 'cancelled_test'
    else null
  end;

  if v_next_status is not null and v_row.status = 'pending_test' then
    update public.purchase_contributions
      set status = v_next_status
      where id = p_contribution_id and status = 'pending_test'
      returning status into v_next_status;
    if not found then
      select status into v_next_status
      from public.purchase_contributions
      where id = p_contribution_id;
    end if;
  else
    v_next_status := v_row.status;
  end if;

  return jsonb_build_object(
    'duplicate', false,
    'status', v_next_status
  );
end;
$function$;

revoke all on function public.homi_start_purchase_contribution(uuid,uuid,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.homi_start_purchase_contribution(uuid,uuid,uuid)
  to authenticated;

revoke all on function public.homi_attach_purchase_contribution_checkout(uuid,uuid,uuid,text,text)
  from public, anon, authenticated, service_role;
grant execute on function public.homi_attach_purchase_contribution_checkout(uuid,uuid,uuid,text,text)
  to service_role;

revoke all on function public.homi_process_stripe_contribution_event(
  text,text,boolean,text,uuid,uuid,uuid,uuid,integer,text,text,text,text
) from public, anon, authenticated, service_role;
grant execute on function public.homi_process_stripe_contribution_event(
  text,text,boolean,text,uuid,uuid,uuid,uuid,integer,text,text,text,text
) to service_role;

notify pgrst, 'reload schema';
commit;

-- Read-only post-installation checks.
select
  to_regclass('public.purchase_contributions') is not null as contribution_table_installed,
  to_regclass('public.purchase_contribution_sessions') is not null as private_session_table_installed,
  to_regclass('public.stripe_contribution_events') is not null as event_deduplication_table_installed,
  (select bool_and(relrowsecurity) from pg_class where oid in (
    'public.purchase_contributions'::regclass,
    'public.purchase_contribution_sessions'::regclass,
    'public.stripe_contribution_events'::regclass
  )) as all_contribution_tables_have_rls,
  (
    not has_table_privilege('authenticated','public.purchase_contributions','INSERT')
    and not has_table_privilege('authenticated','public.purchase_contributions','UPDATE')
    and not has_table_privilege('authenticated','public.purchase_contributions','DELETE')
    and not has_table_privilege('authenticated','public.purchase_contribution_sessions','SELECT')
   and not has_table_privilege('authenticated','public.stripe_contribution_events','SELECT')
    and not has_table_privilege('anon','public.purchase_contributions','SELECT')
   and not has_table_privilege('anon','public.purchase_contribution_sessions','SELECT')
    and not has_table_privilege('anon','public.stripe_contribution_events','SELECT')
   and not has_table_privilege('authenticated','public.purchase_contribution_sessions','INSERT')
   and not has_table_privilege('authenticated','public.purchase_contribution_sessions','UPDATE')
   and not has_table_privilege('authenticated','public.purchase_contribution_sessions','DELETE')
   and not has_table_privilege('authenticated','public.stripe_contribution_events','INSERT')
   and not has_table_privilege('authenticated','public.stripe_contribution_events','UPDATE')
   and not has_table_privilege('authenticated','public.stripe_contribution_events','DELETE')
   and not has_table_privilege('anon','public.purchase_contributions','INSERT')
   and not has_table_privilege('anon','public.purchase_contributions','UPDATE')
   and not has_table_privilege('anon','public.purchase_contributions','DELETE')
   and not has_table_privilege('anon','public.purchase_contribution_sessions','INSERT')
   and not has_table_privilege('anon','public.purchase_contribution_sessions','UPDATE')
   and not has_table_privilege('anon','public.purchase_contribution_sessions','DELETE')
   and not has_table_privilege('anon','public.stripe_contribution_events','INSERT')
   and not has_table_privilege('anon','public.stripe_contribution_events','UPDATE')
   and not has_table_privilege('anon','public.stripe_contribution_events','DELETE')
   and not has_table_privilege('service_role','public.purchase_contributions','SELECT')
   and not has_table_privilege('service_role','public.purchase_contribution_sessions','SELECT')
   and not has_table_privilege('service_role','public.stripe_contribution_events','SELECT')
  ) as direct_writes_and_private_reads_blocked,
  not has_column_privilege(
    'authenticated','public.purchase_contributions','request_idempotency_key','SELECT'
  ) as idempotency_key_hidden_from_clients,
  has_function_privilege(
    'authenticated','public.homi_start_purchase_contribution(uuid,uuid,uuid)','EXECUTE'
  ) as authenticated_start_rpc_enabled,
  not has_function_privilege(
    'authenticated','public.homi_attach_purchase_contribution_checkout(uuid,uuid,uuid,text,text)','EXECUTE'
  ) as authenticated_attach_rpc_blocked,
  has_function_privilege(
    'service_role','public.homi_attach_purchase_contribution_checkout(uuid,uuid,uuid,text,text)','EXECUTE'
  ) as service_attach_rpc_enabled,
  not has_function_privilege(
    'anon','public.homi_start_purchase_contribution(uuid,uuid,uuid)','EXECUTE'
  ) as anonymous_start_rpc_blocked,
  not has_function_privilege(
    'authenticated','public.homi_process_stripe_contribution_event(text,text,boolean,text,uuid,uuid,uuid,uuid,integer,text,text,text,text)','EXECUTE'
  ) as authenticated_webhook_rpc_blocked,
  has_function_privilege(
    'service_role','public.homi_process_stripe_contribution_event(text,text,boolean,text,uuid,uuid,uuid,uuid,integer,text,text,text,text)','EXECUTE'
  ) as service_webhook_rpc_enabled;
