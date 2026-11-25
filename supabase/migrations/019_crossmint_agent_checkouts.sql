-- Crossmint Agent Checkout reservations for Original Homi's Purchasing Agent.
-- This migration is review-only and is never applied by the application.
-- It creates no Crossmint runs, charges, orders, or payment-detail storage.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

do $preflight$
begin
  if to_regclass('public.households') is null
    or to_regclass('public.household_members') is null
    or to_regclass('public.household_invites') is null
    or to_regclass('public.inventory_items') is null
    or to_regclass('public.inventory_events') is null
    or to_regclass('public.profiles') is null
    or to_regclass('public.purchase_proposals') is null
    or to_regclass('public.purchase_approvals') is null
    or to_regclass('public.expense_allocations') is null
    or to_regclass('public.mock_orders') is null
    or to_regclass('public.notifications') is null
    or to_regclass('public.homi_agent_requests') is null
    or to_regclass('public.homi_agent_preferences') is null
    or to_regclass('public.homi_agent_proposals') is null
    or to_regclass('public.homi_agent_proposal_lines') is null
    or to_regclass('public.homi_agent_authorizations') is null
    or to_regclass('public.homi_agent_limits') is null
    or to_regclass('public.homi_agent_orders') is null
    or to_regclass('public.homi_agent_audit') is null
    or to_regclass('public.shelf_suggestions') is null
    or to_regclass('public.homi_agent_crossmint_checkouts') is not null
    or to_regclass('homi_private.homi_agent_action_context') is null
    or to_regprocedure('homi_private.is_member(uuid)') is null
    or to_regprocedure('homi_private.require_member(uuid,boolean)') is null
    or to_regprocedure('homi_private.homi_agent_proposal_hash(uuid)') is null
    or to_regprocedure('public.homi_delete_household(uuid)') is null then
    raise exception 'Migration 019 stopped: the required Homi purchasing schema is missing or the Crossmint table already exists.';
  end if;
  if exists (
    select 1
      from pg_class
     where oid in (
       'public.households'::regclass,
       'public.household_members'::regclass,
        'public.household_invites'::regclass,
        'public.inventory_items'::regclass,
        'public.inventory_events'::regclass,
        'public.purchase_proposals'::regclass,
        'public.purchase_approvals'::regclass,
        'public.expense_allocations'::regclass,
        'public.mock_orders'::regclass,
        'public.notifications'::regclass,
        'public.homi_agent_requests'::regclass,
        'public.homi_agent_preferences'::regclass,
       'public.homi_agent_proposals'::regclass,
       'public.homi_agent_proposal_lines'::regclass,
       'public.homi_agent_authorizations'::regclass,
       'public.homi_agent_limits'::regclass,
        'public.homi_agent_orders'::regclass,
        'public.homi_agent_audit'::regclass,
        'public.shelf_suggestions'::regclass
     )
       and not relrowsecurity
  ) then
    raise exception 'Migration 019 stopped: RLS is not enabled on a required Homi table.';
  end if;
end;
$preflight$;

create table public.homi_agent_crossmint_checkouts (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  proposal_id uuid not null,
  proposal_hash text not null check (proposal_hash ~ '^[0-9a-f]{64}$'),
  initiated_by uuid not null references public.profiles(id),
  approved_by uuid not null references public.profiles(id),
  run_id text unique check (run_id is null or length(run_id) between 1 and 256),
  status text not null default 'starting'
    check (status in (
      'starting','queued','running','awaiting_input','cancel_requested',
      'succeeded','blocked','failed','cancelled'
    )),
  provider_revision integer check (provider_revision is null or provider_revision >= 0),
  input_request_id text check (input_request_id is null or length(input_request_id) between 1 and 256),
  input_message_id uuid,
  input_hash text check (input_hash is null or input_hash ~ '^[0-9a-f]{64}$'),
  input_state text check (input_state is null or input_state in ('pending','accepted')),
  input_attempted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (input_request_id is null and input_message_id is null and input_hash is null and input_state is null and input_attempted_at is null)
    or
    (input_request_id is not null and input_message_id is not null and input_hash is not null and input_state is not null and input_attempted_at is not null)
  ),
  unique (household_id, proposal_id),
  foreign key (household_id, proposal_id)
    references public.homi_agent_proposals(household_id, id) on delete cascade
);

create index homi_agent_crossmint_checkouts_household_recent
  on public.homi_agent_crossmint_checkouts(household_id, created_at desc);
alter table public.homi_agent_crossmint_checkouts enable row level security;
create policy homi_agent_crossmint_checkouts_member_read
  on public.homi_agent_crossmint_checkouts
  for select to authenticated
  using (homi_private.is_member(household_id));
revoke all on public.homi_agent_crossmint_checkouts
  from public, anon, authenticated, service_role;

-- A single approved proposal can reserve only one Crossmint run. The RPC
-- verifies the current proposal hash, current admin role, unexpired and unused
-- approval, and spending limits before making this reservation.
create function public.homi_agent_crossmint_reserve(
  p_household_id uuid,
  p_proposal_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
set lock_timeout = '5s'
set statement_timeout = '10s'
as $function$
declare
  v_proposal public.homi_agent_proposals;
  v_authorization public.homi_agent_authorizations;
  v_limits public.homi_agent_limits;
  v_checkout public.homi_agent_crossmint_checkouts;
  v_hash text;
  v_line_count integer;
  v_retailer_count integer;
  v_retailer text;
  v_start_url text;
  v_lines jsonb;
  v_monthly_spent integer;
begin
  perform homi_private.require_member(p_household_id, true);
  if p_proposal_id is null then
    raise exception 'A Purchasing Agent proposal is required.' using errcode='22023';
  end if;

  select * into v_proposal
    from public.homi_agent_proposals
   where id=p_proposal_id and household_id=p_household_id
   for update;
  if not found then
    raise exception 'Purchasing Agent proposal not found.' using errcode='P0002';
  end if;

  select * into v_checkout
    from public.homi_agent_crossmint_checkouts
   where household_id=p_household_id and proposal_id=p_proposal_id;
  if found then
    return jsonb_build_object(
      'refused',true,
      'reason','This proposal already has a Crossmint checkout reservation.'
    );
  end if;

  if v_proposal.status<>'authorized' then
    return jsonb_build_object(
      'refused',true,
      'reason','Only a currently authorized proposal can start a Crossmint checkout.'
    );
  end if;

  select * into v_authorization
    from public.homi_agent_authorizations
   where household_id=p_household_id
     and proposal_id=p_proposal_id
     and decision='approved'
     and invalidated_at is null
   order by decided_at desc
   limit 1
   for update;
  if not found
    or v_authorization.used_at is not null
    or v_authorization.expires_at<=clock_timestamp() then
    return jsonb_build_object(
      'refused',true,
      'reason','A current, unused administrator approval is required.'
    );
  end if;

  if not exists (
    select 1 from public.household_members
     where household_id=p_household_id
       and user_id=v_authorization.admin_user_id
       and role='admin'
  ) then
    return jsonb_build_object(
      'refused',true,
      'reason','The administrator who approved this proposal no longer has access.'
    );
  end if;

  v_hash:=homi_private.homi_agent_proposal_hash(p_proposal_id);
  if v_hash is null
    or v_hash is distinct from v_proposal.proposal_hash
    or v_hash is distinct from v_authorization.proposal_hash then
    return jsonb_build_object(
      'refused',true,
      'reason','Proposal details changed after approval. Request a fresh administrator review.'
    );
  end if;

  select count(*),count(distinct line.retailer),min(line.retailer)
    into v_line_count,v_retailer_count,v_retailer
    from public.homi_agent_proposal_lines line
   where line.household_id=p_household_id and line.proposal_id=p_proposal_id;
  if v_line_count=0 then
    return jsonb_build_object('refused',true,'reason','This proposal has no items to check out.');
  end if;
  if v_retailer_count<>1 then
    return jsonb_build_object(
      'refused',true,
      'reason','Crossmint checkout currently requires one retailer per approved proposal.'
    );
  end if;
  select line.product_url into v_start_url
    from public.homi_agent_proposal_lines line
   where line.household_id=p_household_id and line.proposal_id=p_proposal_id
   order by line.id
   limit 1;

  select * into v_limits
    from public.homi_agent_limits
   where household_id=p_household_id
   for update;
  if not found then
    return jsonb_build_object('refused',true,'reason','Household spending limits are unavailable.');
  end if;
  v_monthly_spent:=case
    when v_limits.month_start=date_trunc('month',clock_timestamp() at time zone 'UTC')::date
      then v_limits.monthly_spent_cents
    else 0
  end;
  if v_proposal.total_cents>v_limits.per_order_cents
    or v_proposal.total_cents>greatest(0,v_limits.monthly_limit_cents-v_monthly_spent) then
    return jsonb_build_object(
      'refused',true,
      'reason','Current household spending limits do not allow this checkout.'
    );
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'name',line.name,
    'brand',line.brand,
    'size',line.size,
    'quantity',line.quantity,
    'unit_price_cents',line.unit_price_cents,
    'total_cents',line.total_cents,
    'retailer',line.retailer,
    'product_url',line.product_url
  ) order by line.id),'[]'::jsonb)
    into v_lines
    from public.homi_agent_proposal_lines line
   where line.household_id=p_household_id and line.proposal_id=p_proposal_id;

  insert into public.homi_agent_crossmint_checkouts(
    household_id,proposal_id,proposal_hash,initiated_by,approved_by,status
  ) values (
    p_household_id,p_proposal_id,v_hash,auth.uid(),v_authorization.admin_user_id,'starting'
  ) returning * into v_checkout;

  return jsonb_build_object(
    'refused',false,
    'checkout',jsonb_build_object(
      'id',v_checkout.id,
      'household_id',v_checkout.household_id,
      'proposal_id',v_checkout.proposal_id,
      'proposal_hash',v_checkout.proposal_hash,
      'initiated_by',v_checkout.initiated_by,
      'approved_by',v_checkout.approved_by,
      'run_id',v_checkout.run_id,
      'status',v_checkout.status,
      'provider_revision',v_checkout.provider_revision,
      'created_at',v_checkout.created_at,
      'updated_at',v_checkout.updated_at,
      'total_cents',v_proposal.total_cents,
      'retailer',v_retailer,
      'start_url',v_start_url,
      'lines',v_lines,
      'authorization_expires_at',v_authorization.expires_at
    )
  );
end;
$function$;

-- Recheck the reservation immediately before the provider request. This
-- catches an intervening proposal edit, approval expiry, limit change, or
-- administrator role removal after the reservation transaction committed.
create function public.homi_agent_crossmint_validate_start(
  p_household_id uuid,
  p_proposal_id uuid,
  p_proposal_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
set lock_timeout = '5s'
set statement_timeout = '10s'
as $function$
declare
  v_checkout public.homi_agent_crossmint_checkouts;
  v_proposal public.homi_agent_proposals;
  v_authorization public.homi_agent_authorizations;
  v_limits public.homi_agent_limits;
  v_hash text;
  v_spent integer;
begin
  perform homi_private.require_member(p_household_id,true);
  select * into v_checkout
    from public.homi_agent_crossmint_checkouts
   where household_id=p_household_id and proposal_id=p_proposal_id
   for update;
  if not found or v_checkout.initiated_by<>auth.uid()
    or v_checkout.run_id is not null or v_checkout.status<>'starting'
    or v_checkout.proposal_hash is distinct from p_proposal_hash then
    return jsonb_build_object(
      'authorized',false,
      'reason','The Crossmint reservation is no longer valid.'
    );
  end if;

  select * into v_proposal
    from public.homi_agent_proposals
   where household_id=p_household_id and id=p_proposal_id
   for update;
  if not found or v_proposal.status<>'authorized' then
    return jsonb_build_object(
      'authorized',false,
      'reason','The proposal is no longer authorized.'
    );
  end if;
  select * into v_authorization
    from public.homi_agent_authorizations
   where household_id=p_household_id
     and proposal_id=p_proposal_id
   order by decided_at desc
   limit 1
   for update;
  if not found
    or v_authorization.decision<>'approved'
    or v_authorization.invalidated_at is not null
    or v_authorization.used_at is not null
    or v_authorization.expires_at<=clock_timestamp()
    or v_authorization.admin_user_id is distinct from v_checkout.approved_by
    or not exists (
      select 1 from public.household_members
       where household_id=p_household_id
         and user_id=v_authorization.admin_user_id
         and role='admin'
    ) then
    return jsonb_build_object(
      'authorized',false,
      'reason','The current administrator approval is missing, expired, or no longer valid.'
    );
  end if;
  v_hash:=homi_private.homi_agent_proposal_hash(p_proposal_id);
  if v_hash is null
    or v_hash is distinct from v_checkout.proposal_hash
    or v_hash is distinct from v_proposal.proposal_hash
    or v_hash is distinct from v_authorization.proposal_hash then
    return jsonb_build_object(
      'authorized',false,
      'reason','Proposal details changed after approval.'
    );
  end if;

  select * into v_limits
    from public.homi_agent_limits
   where household_id=p_household_id
   for update;
  if not found then
    return jsonb_build_object('authorized',false,'reason','Household spending limits are unavailable.');
  end if;
  v_spent:=case
    when v_limits.month_start=date_trunc('month',clock_timestamp() at time zone 'UTC')::date
      then v_limits.monthly_spent_cents
    else 0
  end;
  if v_proposal.total_cents>v_limits.per_order_cents
    or v_proposal.total_cents>greatest(0,v_limits.monthly_limit_cents-v_spent) then
    return jsonb_build_object('authorized',false,'reason','Current household spending limits do not allow this checkout.');
  end if;

  return jsonb_build_object(
    'authorized',true,
    'admin_user_id',v_authorization.admin_user_id,
    'proposal_hash',v_hash,
    'expires_at',v_authorization.expires_at
  );
end;
$function$;

-- The route supplies the Crossmint run ID only after a successful mocked/live
-- provider response. The reservation remains unique even if the request's
-- outcome is uncertain, preventing a second run from being created.
create function public.homi_agent_crossmint_attach_run(
  p_household_id uuid,
  p_proposal_id uuid,
  p_run_id text,
  p_status text,
  p_provider_revision integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
set lock_timeout = '5s'
set statement_timeout = '10s'
as $function$
declare v_checkout public.homi_agent_crossmint_checkouts;
begin
  perform homi_private.require_member(p_household_id,true);
  if p_proposal_id is null or p_run_id is null or length(p_run_id) not between 1 and 256
    or p_status not in ('queued','running','awaiting_input','succeeded','blocked','failed','cancelled')
    or (p_provider_revision is not null and p_provider_revision<0) then
    raise exception 'Invalid Crossmint run details.' using errcode='22023';
  end if;
  select * into v_checkout
    from public.homi_agent_crossmint_checkouts
   where household_id=p_household_id and proposal_id=p_proposal_id
   for update;
  if not found then
    raise exception 'Crossmint checkout reservation not found.' using errcode='P0002';
  end if;
  if v_checkout.initiated_by<>auth.uid() then
    raise exception 'Only the administrator who started this checkout can attach its run.' using errcode='42501';
  end if;
  if v_checkout.run_id is not null then
    if v_checkout.run_id=p_run_id then
      return jsonb_build_object('duplicate',true,'checkout',to_jsonb(v_checkout));
    end if;
    raise exception 'A different Crossmint run is already attached.' using errcode='23505';
  end if;
  if v_checkout.status<>'starting' then
    raise exception 'The Crossmint reservation is no longer starting.' using errcode='22023';
  end if;
  update public.homi_agent_crossmint_checkouts
     set run_id=p_run_id,status=p_status,provider_revision=p_provider_revision,
         updated_at=clock_timestamp()
   where id=v_checkout.id
   returning * into v_checkout;
  return jsonb_build_object('duplicate',false,'checkout',to_jsonb(v_checkout));
end;
$function$;

-- The response is household scoped and marks whether the current proposal
-- still matches the approved snapshot. The API must not poll a changed proposal.
create function public.homi_agent_crossmint_get(
  p_household_id uuid,
  p_proposal_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
set statement_timeout = '10s'
as $function$
declare
  v_checkout public.homi_agent_crossmint_checkouts;
  v_proposal public.homi_agent_proposals;
  v_authorization public.homi_agent_authorizations;
  v_total_cents integer;
  v_retailer text;
  v_start_url text;
  v_current_hash text;
  v_approval_current boolean:=false;
begin
  perform homi_private.require_member(p_household_id,false);
  select * into v_checkout
    from public.homi_agent_crossmint_checkouts
   where household_id=p_household_id and proposal_id=p_proposal_id;
  if not found then
    return jsonb_build_object('found',false);
  end if;
  select * into v_proposal
    from public.homi_agent_proposals
   where household_id=p_household_id and id=p_proposal_id;
  v_current_hash:=homi_private.homi_agent_proposal_hash(p_proposal_id);
  select * into v_authorization
    from public.homi_agent_authorizations
   where household_id=p_household_id and proposal_id=p_proposal_id
   order by decided_at desc
   limit 1;
  v_approval_current:=found
    and v_authorization.decision='approved'
    and v_authorization.proposal_hash=v_checkout.proposal_hash
    and v_authorization.invalidated_at is null
    and v_authorization.used_at is null
    and v_authorization.expires_at>clock_timestamp()
    and exists (
      select 1 from public.household_members
       where household_id=p_household_id
         and user_id=v_authorization.admin_user_id
         and role='admin'
    );
  select proposal.total_cents into v_total_cents
    from public.homi_agent_proposals proposal
   where proposal.household_id=p_household_id and proposal.id=p_proposal_id;
  select min(line.retailer),(array_agg(line.product_url order by line.id))[1]
    into v_retailer,v_start_url
    from public.homi_agent_proposal_lines line
   where line.household_id=p_household_id and line.proposal_id=p_proposal_id;
  return jsonb_build_object(
    'found',true,
    'checkout',jsonb_build_object(
      'id',v_checkout.id,
      'household_id',v_checkout.household_id,
      'proposal_id',v_checkout.proposal_id,
      'proposal_hash',v_checkout.proposal_hash,
      'initiated_by',v_checkout.initiated_by,
      'approved_by',v_checkout.approved_by,
      'run_id',v_checkout.run_id,
      'status',v_checkout.status,
      'provider_revision',v_checkout.provider_revision,
      'total_cents',v_total_cents,
      'retailer',v_retailer,
      'start_url',v_start_url,
      'input_request_id',v_checkout.input_request_id,
      'input_message_id',v_checkout.input_message_id,
      'input_hash',v_checkout.input_hash,
      'input_state',v_checkout.input_state,
      'input_attempted_at',v_checkout.input_attempted_at,
      'created_at',v_checkout.created_at,
      'updated_at',v_checkout.updated_at,
      'proposal_matches',v_proposal.status='authorized'
        and v_current_hash=v_checkout.proposal_hash
        and v_proposal.proposal_hash=v_checkout.proposal_hash
        and v_approval_current
    )
  );
end;
$function$;

-- The route hashes the exact safe answer without persisting its value. A
-- request/message pair is unique per checkout; retries must use the same ID
-- and hash. The lease prevents parallel submissions while permitting a
-- same-body retry after an uncertain provider response.
create function public.homi_agent_crossmint_reserve_input(
  p_household_id uuid,
  p_proposal_id uuid,
  p_request_id text,
  p_message_id uuid,
  p_answer_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
set lock_timeout = '5s'
set statement_timeout = '10s'
as $function$
declare
  v_checkout public.homi_agent_crossmint_checkouts;
  v_proposal public.homi_agent_proposals;
  v_authorization public.homi_agent_authorizations;
  v_proposal_found boolean;
  v_authorization_found boolean;
  v_hash text;
begin
  perform homi_private.require_member(p_household_id,true);
  if p_request_id is null or length(p_request_id) not between 1 and 256
    or p_message_id is null
    or p_answer_hash is null
    or p_answer_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid Crossmint response reservation.' using errcode='22023';
  end if;

  select * into v_checkout
    from public.homi_agent_crossmint_checkouts
   where household_id=p_household_id and proposal_id=p_proposal_id
   for update;
  if not found or v_checkout.run_id is null
    or v_checkout.initiated_by<>auth.uid()
    or v_checkout.status in ('cancel_requested','succeeded','blocked','failed','cancelled') then
    return jsonb_build_object('allowed',false,'reason','The saved Crossmint run is unavailable.');
  end if;

  select * into v_proposal
    from public.homi_agent_proposals
   where household_id=p_household_id and id=p_proposal_id
   for update;
  v_proposal_found:=found;
  select * into v_authorization
    from public.homi_agent_authorizations
   where household_id=p_household_id and proposal_id=p_proposal_id
   order by decided_at desc limit 1 for update;
  v_authorization_found:=found;
  v_hash:=homi_private.homi_agent_proposal_hash(p_proposal_id);
  if not v_proposal_found
    or not v_authorization_found
    or v_proposal.status<>'authorized'
    or v_hash is distinct from v_checkout.proposal_hash
    or v_hash is distinct from v_proposal.proposal_hash
    or v_authorization.decision<>'approved'
    or v_authorization.proposal_hash is distinct from v_checkout.proposal_hash
    or v_authorization.invalidated_at is not null
    or v_authorization.used_at is not null
    or v_authorization.expires_at<=clock_timestamp()
    or v_authorization.admin_user_id is distinct from v_checkout.approved_by
    or not exists (
      select 1 from public.household_members
       where household_id=p_household_id and user_id=auth.uid() and role='admin'
    )
    or not exists (
      select 1 from public.household_members
       where household_id=p_household_id
         and user_id=v_authorization.admin_user_id
         and role='admin'
    ) then
    return jsonb_build_object('allowed',false,'reason','The exact proposal approval is no longer current.');
  end if;

  if v_checkout.input_request_id=p_request_id then
    if v_checkout.input_message_id is distinct from p_message_id
      or v_checkout.input_hash is distinct from p_answer_hash then
      return jsonb_build_object('allowed',false,'reason','This request was already submitted with different answer details.');
    end if;
    if v_checkout.input_state='accepted' then
      return jsonb_build_object('allowed',false,'accepted',true,'duplicate',true);
    end if;
    if v_checkout.input_attempted_at>clock_timestamp()-interval '60 seconds' then
      return jsonb_build_object('allowed',false,'inProgress',true);
    end if;
    update public.homi_agent_crossmint_checkouts
       set input_attempted_at=clock_timestamp(),updated_at=clock_timestamp()
     where id=v_checkout.id;
    return jsonb_build_object('allowed',true,'retry',true);
  end if;

  update public.homi_agent_crossmint_checkouts
     set input_request_id=p_request_id,
         input_message_id=p_message_id,
         input_hash=p_answer_hash,
         input_state='pending',
         input_attempted_at=clock_timestamp(),
         updated_at=clock_timestamp()
   where id=v_checkout.id;
  return jsonb_build_object('allowed',true,'retry',false);
end;
$function$;

create function public.homi_agent_crossmint_finish_input(
  p_household_id uuid,
  p_proposal_id uuid,
  p_request_id text,
  p_message_id uuid,
  p_answer_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
set lock_timeout = '5s'
set statement_timeout = '10s'
as $function$
declare v_checkout public.homi_agent_crossmint_checkouts;
begin
  perform homi_private.require_member(p_household_id,true);
  update public.homi_agent_crossmint_checkouts
     set input_state='accepted',updated_at=clock_timestamp()
   where household_id=p_household_id
     and proposal_id=p_proposal_id
     and initiated_by=auth.uid()
     and input_request_id=p_request_id
     and input_message_id=p_message_id
     and input_hash=p_answer_hash
     and input_state='pending'
   returning * into v_checkout;
  if not found then
    return jsonb_build_object('accepted',false);
  end if;
  return jsonb_build_object('accepted',true);
end;
$function$;

-- Read-only readiness probe for the authenticated UI. It confirms the table,
-- household RLS, private-write posture, and every RPC needed by this version
-- without exposing schema details or contacting Crossmint.
create function public.homi_agent_crossmint_readiness(p_household_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
set statement_timeout = '5s'
as $function$
declare
  v_table regclass;
  v_rls boolean:=false;
  v_ready boolean:=true;
  v_security_definer boolean:=false;
  v_signature text;
  v_function regprocedure;
  v_required text[]:=array[
    'public.homi_agent_crossmint_reserve(uuid,uuid)',
    'public.homi_agent_crossmint_validate_start(uuid,uuid,text)',
    'public.homi_agent_crossmint_attach_run(uuid,uuid,text,text,integer)',
    'public.homi_agent_crossmint_get(uuid,uuid)',
    'public.homi_agent_crossmint_reserve_input(uuid,uuid,text,uuid,text)',
    'public.homi_agent_crossmint_finish_input(uuid,uuid,text,uuid,text)'
  ];
begin
  perform homi_private.require_member(p_household_id,false);
  v_table:=to_regclass('public.homi_agent_crossmint_checkouts');
  if v_table is null then
    return jsonb_build_object('available',false);
  end if;
  select relrowsecurity into v_rls from pg_class where oid=v_table;
  v_ready:=coalesce(v_rls,false)
    and exists (
      select 1 from pg_policies
       where schemaname='public'
         and tablename='homi_agent_crossmint_checkouts'
         and policyname='homi_agent_crossmint_checkouts_member_read'
         and cmd='SELECT'
    )
    and not has_table_privilege('authenticated',v_table,'INSERT')
    and not has_table_privilege('authenticated',v_table,'UPDATE')
    and not has_table_privilege('authenticated',v_table,'DELETE');
  foreach v_signature in array v_required loop
    v_function:=to_regprocedure(v_signature);
    if v_function is null then
      v_ready:=false;
    else
      select prosecdef into v_security_definer from pg_proc where oid=v_function::oid;
      if not coalesce(v_security_definer,false)
        or not has_function_privilege('authenticated',v_function,'EXECUTE')
        or has_function_privilege('anon',v_function,'EXECUTE') then
        v_ready:=false;
      end if;
    end if;
  end loop;
  return jsonb_build_object('available',v_ready);
end;
$function$;

revoke all on function public.homi_agent_crossmint_reserve(uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.homi_agent_crossmint_reserve(uuid,uuid)
  to authenticated;
revoke all on function public.homi_agent_crossmint_validate_start(uuid,uuid,text)
  from public,anon,authenticated,service_role;
grant execute on function public.homi_agent_crossmint_validate_start(uuid,uuid,text)
  to authenticated;
revoke all on function public.homi_agent_crossmint_attach_run(uuid,uuid,text,text,integer)
  from public,anon,authenticated,service_role;
grant execute on function public.homi_agent_crossmint_attach_run(uuid,uuid,text,text,integer)
  to authenticated;
revoke all on function public.homi_agent_crossmint_get(uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.homi_agent_crossmint_get(uuid,uuid)
  to authenticated;
revoke all on function public.homi_agent_crossmint_reserve_input(uuid,uuid,text,uuid,text)
  from public,anon,authenticated,service_role;
grant execute on function public.homi_agent_crossmint_reserve_input(uuid,uuid,text,uuid,text)
  to authenticated;
revoke all on function public.homi_agent_crossmint_finish_input(uuid,uuid,text,uuid,text)
  from public,anon,authenticated,service_role;
grant execute on function public.homi_agent_crossmint_finish_input(uuid,uuid,text,uuid,text)
  to authenticated;
revoke all on function public.homi_agent_crossmint_readiness(uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.homi_agent_crossmint_readiness(uuid)
  to authenticated;

-- Preserve the existing guarded household deletion checks and explicitly add
-- this new household-owned child table to every allowlist and delete pass.
create or replace function public.homi_delete_household(p_household_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog
set lock_timeout = '5s'
set statement_timeout = '30s'
as $function$
declare v_locked_household_id uuid;
begin
  if auth.uid() is null then raise exception 'Sign in required.' using errcode='42501'; end if;
  if p_household_id is null then raise exception 'A household ID is required.' using errcode='22023'; end if;
  select household.id into v_locked_household_id
    from public.households household
   where household.id=p_household_id and (
     household.owner_id=auth.uid() or exists (
       select 1 from public.household_members member
        where member.household_id=household.id and member.user_id=auth.uid() and member.role='admin'
     )
   ) for update of household;
  if not found then raise exception 'Household not found or access denied.' using errcode='P0002'; end if;

  if exists (
    with recursive household_tree(relid,path) as (
      select to_regclass('public.households')::oid,array[to_regclass('public.households')::oid]::oid[]
      union all
      select fk.conrelid,tree.path||fk.conrelid
        from household_tree tree join pg_constraint fk on fk.contype='f' and fk.confrelid=tree.relid
       where not fk.conrelid=any(tree.path)
    )
    select 1 from household_tree tree
      join pg_class rel on rel.oid=tree.relid
      join pg_namespace ns on ns.oid=rel.relnamespace
     where not exists (
       select 1 from unnest(array[
         'public.households','public.household_members','public.household_invites',
         'public.inventory_items','public.inventory_events','public.purchase_proposals',
         'public.purchase_approvals','public.expense_allocations','public.mock_orders',
         'public.notifications','public.homi_agent_requests','public.homi_agent_preferences',
         'public.homi_agent_limits','public.homi_agent_proposals','public.homi_agent_proposal_lines',
         'public.homi_agent_authorizations','public.homi_agent_orders','public.homi_agent_audit',
          'public.shelf_suggestions',
         'public.homi_agent_crossmint_checkouts'
       ]::text[]) expected(table_name)
       where to_regclass(expected.table_name)=rel.oid
     )
  ) or exists (
    select 1 from pg_attribute attr join pg_class rel on rel.oid=attr.attrelid
      join pg_namespace ns on ns.oid=rel.relnamespace
     where attr.attnum>0 and not attr.attisdropped
       and attr.attname in ('household_id','home_id') and rel.relkind in ('r','p')
       and ns.nspname not like 'pg_%' and ns.nspname<>'information_schema'
       and not (
         ns.nspname='public' and rel.relname in (
           'household_members','household_invites','inventory_items','inventory_events',
           'purchase_proposals','purchase_approvals','expense_allocations','mock_orders',
           'notifications','homi_agent_requests','homi_agent_preferences','homi_agent_limits',
           'homi_agent_proposals','homi_agent_proposal_lines','homi_agent_authorizations',
            'homi_agent_orders','homi_agent_audit','shelf_suggestions',
            'homi_agent_crossmint_checkouts'
         )
       )
  ) then
    raise exception 'Household data links changed. No data was deleted; review the schema and update this function.'
      using errcode='55000';
  end if;

  if exists (
    select 1 from unnest(array[
      'public.households','public.household_members','public.household_invites',
      'public.inventory_items','public.inventory_events','public.purchase_proposals',
      'public.purchase_approvals','public.expense_allocations','public.mock_orders',
      'public.notifications','public.homi_agent_requests','public.homi_agent_preferences',
      'public.homi_agent_limits','public.homi_agent_proposals','public.homi_agent_proposal_lines',
      'public.homi_agent_authorizations','public.homi_agent_orders','public.homi_agent_audit',
      'public.shelf_suggestions',
      'public.homi_agent_crossmint_checkouts'
    ]::text[]) expected(table_name)
    join pg_class rel on rel.oid=to_regclass(expected.table_name)
    where not rel.relrowsecurity
  ) then
    raise exception 'Row-level security changed. No data was deleted.' using errcode='55000';
  end if;
  if to_regclass('public.agent_runs') is not null or to_regclass('public.restock_requests') is not null then
    raise exception 'Legacy optional household data needs review. No data was deleted.' using errcode='55000';
  end if;
  if exists (
    select 1 from public.homi_agent_proposal_lines line
    join public.homi_agent_proposals proposal on proposal.id=line.proposal_id
    join public.purchase_proposals purchase on purchase.id=line.purchase_proposal_id
    where (line.household_id=p_household_id or proposal.household_id=p_household_id
      or purchase.household_id=p_household_id)
      and (line.household_id is distinct from proposal.household_id
        or line.household_id is distinct from purchase.household_id)
  ) or exists (
    select 1 from public.homi_agent_orders order_row
    join public.homi_agent_proposals proposal on proposal.id=order_row.proposal_id
    where (order_row.household_id=p_household_id or proposal.household_id=p_household_id)
      and order_row.household_id is distinct from proposal.household_id
  ) or exists (
    select 1 from public.homi_agent_crossmint_checkouts checkout_row
    join public.homi_agent_proposals proposal on proposal.id=checkout_row.proposal_id
    where (checkout_row.household_id=p_household_id or proposal.household_id=p_household_id)
      and checkout_row.household_id is distinct from proposal.household_id
  ) then
    raise exception 'Purchasing Agent records link across households. No data was deleted.'
      using errcode='55000';
  end if;
  if exists (
    select 1 from public.purchase_approvals approval
    left join public.purchase_proposals proposal on proposal.id=approval.proposal_id
    where (approval.household_id=p_household_id or proposal.household_id=p_household_id)
      and approval.household_id is distinct from proposal.household_id
  ) or exists (
    select 1 from public.expense_allocations allocation
    left join public.purchase_proposals proposal on proposal.id=allocation.proposal_id
    where (allocation.household_id=p_household_id or proposal.household_id=p_household_id)
      and allocation.household_id is distinct from proposal.household_id
  ) or exists (
    select 1 from public.expense_allocations allocation
    join public.homi_agent_orders agent_order on agent_order.id=allocation.agent_order_id
    where (allocation.household_id=p_household_id or agent_order.household_id=p_household_id)
      and allocation.household_id is distinct from agent_order.household_id
  ) or exists (
    select 1 from public.mock_orders order_row
    left join public.purchase_proposals proposal on proposal.id=order_row.proposal_id
    where (order_row.household_id=p_household_id or proposal.household_id=p_household_id)
      and order_row.household_id is distinct from proposal.household_id
  ) then
    raise exception 'Purchase records are linked across households. No data was deleted.' using errcode='55000';
  end if;

  insert into homi_private.homi_agent_action_context(
    transaction_id,action,purchase_proposal_id
  )
  select txid_current(),'delete_household',line.purchase_proposal_id
    from public.homi_agent_proposal_lines line
   where line.household_id=p_household_id
  on conflict do nothing;
  delete from public.homi_agent_crossmint_checkouts where household_id=p_household_id;
  delete from public.homi_agent_orders where household_id=p_household_id;
  delete from public.homi_agent_authorizations where household_id=p_household_id;
  delete from public.homi_agent_proposal_lines where household_id=p_household_id;
  delete from homi_private.homi_agent_action_context
   where transaction_id=txid_current() and action='delete_household';
  delete from public.homi_agent_proposals where household_id=p_household_id;
  delete from public.homi_agent_audit where household_id=p_household_id;
  delete from public.homi_agent_requests where household_id=p_household_id;
  delete from public.homi_agent_preferences where household_id=p_household_id;
  delete from public.homi_agent_limits where household_id=p_household_id;
  delete from public.shelf_suggestions where household_id=p_household_id;
  delete from public.notifications where household_id=p_household_id;
  delete from public.purchase_approvals where household_id=p_household_id;
  delete from public.expense_allocations where household_id=p_household_id;
  delete from public.mock_orders where household_id=p_household_id;
  delete from public.purchase_proposals where household_id=p_household_id;
  delete from public.household_invites where household_id=p_household_id;
  delete from public.inventory_events where household_id=p_household_id;
  delete from public.inventory_items where household_id=p_household_id;
  delete from public.household_members where household_id=p_household_id;
  delete from public.households where id=p_household_id;
  if not found then raise exception 'Household not found or access denied.' using errcode='P0002'; end if;
end;
$function$;
revoke all on function public.homi_delete_household(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.homi_delete_household(uuid) to authenticated;

notify pgrst,'reload schema';
commit;

-- Read-only installation checks for manual review; this migration is not
-- executed automatically by Homi.
select
  (select relrowsecurity from pg_class
    where oid='public.homi_agent_crossmint_checkouts'::regclass) as crossmint_rls_enabled,
  not has_table_privilege('authenticated','public.homi_agent_crossmint_checkouts','INSERT')
    and not has_table_privilege('authenticated','public.homi_agent_crossmint_checkouts','UPDATE')
    and not has_table_privilege('authenticated','public.homi_agent_crossmint_checkouts','DELETE')
    as direct_crossmint_writes_blocked,
  has_function_privilege('authenticated','public.homi_agent_crossmint_reserve(uuid,uuid)','EXECUTE')
    as guarded_reservation_rpc_enabled,
  has_function_privilege('authenticated','public.homi_agent_crossmint_validate_start(uuid,uuid,text)','EXECUTE')
    as immediate_approval_recheck_rpc_enabled,
  has_function_privilege('authenticated','public.homi_agent_crossmint_get(uuid,uuid)','EXECUTE')
    as household_scoped_status_rpc_enabled,
  has_function_privilege('authenticated','public.homi_agent_crossmint_attach_run(uuid,uuid,text,text,integer)','EXECUTE')
    as administrator_scoped_run_attach_rpc_enabled;
