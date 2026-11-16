-- DEVELOPMENT migration for M3 proposal approvals, exact CAD splits and mock history.
-- Safe boundary: no retailer, ordering, Stripe, Crossmint or payment API is called.
-- Apply only to Homi's development Supabase project after reviewing this file.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '15s';

create table public.purchase_proposals (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  -- Snapshot only; inventory deletion must not erase a proposal or mock receipt.
  item_id uuid not null,
  item_name text not null check (length(btrim(item_name)) between 1 and 80),
  created_by uuid not null references public.profiles(id),
  created_by_name text not null,
  product_title text not null check (length(btrim(product_title)) between 1 and 240),
  retailer text not null check (length(btrim(retailer)) between 1 and 120),
  product_url text not null check (product_url ~ '^https://[^[:space:]]+$'),
  listed_price text check (listed_price is null or length(listed_price) <= 40),
  currency_code text check (currency_code is null or currency_code in ('CAD','USD','EUR','GBP')),
  estimated_total_cents integer not null check (estimated_total_cents between 1 and 10000000),
  estimate_basis text not null check (estimate_basis in ('listing_price','household_estimate')),
  status text not null default 'awaiting_approval'
    check (status in ('awaiting_approval','approved','rejected','recorded_simulated')),
  idempotency_key uuid not null,
  decision_at timestamptz,
  decision_by uuid references public.profiles(id),
  decision_by_name text,
  created_at timestamptz not null default now(),
  unique (created_by,idempotency_key),
  check (estimate_basis <> 'listing_price' or (currency_code='CAD' and listed_price is not null)),
  check ((decision_at is null) = (decision_by is null)),
  check ((decision_by is null) = (decision_by_name is null)),
  check ((status = 'awaiting_approval') = (decision_at is null))
);
create index purchase_proposals_household_recent
  on public.purchase_proposals(household_id,created_at desc);

create table public.purchase_approvals (
  proposal_id uuid primary key references public.purchase_proposals(id) on delete cascade,
  household_id uuid not null references public.households(id) on delete cascade,
  reviewer_id uuid not null references public.profiles(id),
  reviewer_name text not null,
  decision text not null check (decision in ('approved','rejected')),
  decided_at timestamptz not null default now()
);

create table public.expense_allocations (
  proposal_id uuid not null references public.purchase_proposals(id) on delete cascade,
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null references public.profiles(id),
  display_name text not null,
  amount_cents integer not null check (amount_cents >= 0),
  created_at timestamptz not null default now(),
  primary key (proposal_id,user_id)
);
create index expense_allocations_user on public.expense_allocations(household_id,user_id);

create table public.mock_orders (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid not null unique references public.purchase_proposals(id) on delete cascade,
  household_id uuid not null references public.households(id) on delete cascade,
  created_by uuid not null references public.profiles(id),
  receipt_code text not null unique,
  total_cents integer not null check (total_cents between 1 and 10000000),
  status text not null default 'simulated' check (status = 'simulated'),
  idempotency_key uuid not null,
  created_at timestamptz not null default now(),
  unique (created_by,idempotency_key)
);
create index mock_orders_household_recent on public.mock_orders(household_id,created_at desc);

alter table public.purchase_proposals enable row level security;
alter table public.purchase_approvals enable row level security;
alter table public.expense_allocations enable row level security;
alter table public.mock_orders enable row level security;

create policy purchase_proposals_member_read on public.purchase_proposals
  for select to authenticated using (homi_private.is_member(household_id));
create policy purchase_approvals_member_read on public.purchase_approvals
  for select to authenticated using (homi_private.is_member(household_id));
create policy expense_allocations_member_read on public.expense_allocations
  for select to authenticated using (homi_private.is_member(household_id));
create policy mock_orders_member_read on public.mock_orders
  for select to authenticated using (homi_private.is_member(household_id));

revoke all on public.purchase_proposals,public.purchase_approvals,
  public.expense_allocations,public.mock_orders from public,anon,authenticated;
grant select on public.purchase_proposals,public.purchase_approvals,
  public.expense_allocations,public.mock_orders to authenticated;

create function public.homi_create_purchase_proposal(
  p_household_id uuid,p_item_id uuid,p_product_title text,p_retailer text,
  p_product_url text,p_listed_price text,p_currency_code text,
  p_estimated_total_cents integer,p_estimate_basis text,p_idempotency_key uuid
)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_row public.purchase_proposals;
  v_existing public.purchase_proposals;
  v_actor_name text;
  v_item_name text;
begin
  perform homi_private.require_member(p_household_id);
  if p_idempotency_key is null
    or p_product_title is null or length(btrim(p_product_title)) not between 1 and 240
    or p_retailer is null or length(btrim(p_retailer)) not between 1 and 120
    or p_product_url is null or p_product_url !~ '^https://[^[:space:]]+$'
    or p_estimated_total_cents is null or p_estimated_total_cents not between 1 and 10000000
    or p_estimate_basis not in ('listing_price','household_estimate')
    or (p_estimate_basis='listing_price' and (p_currency_code is distinct from 'CAD' or p_listed_price is null))
    or (p_listed_price is not null and length(p_listed_price)>40)
    or (p_currency_code is not null and p_currency_code not in ('CAD','USD','EUR','GBP')) then
    raise exception 'Invalid purchase proposal details.' using errcode='22023';
  end if;
  select name into v_item_name from public.inventory_items
    where id=p_item_id and household_id=p_household_id;
  if not found then raise exception 'Not found' using errcode='P0002'; end if;
  select display_name into v_actor_name from public.profiles where id=auth.uid();
  if v_actor_name is null then raise exception 'Sign in required' using errcode='42501'; end if;

  perform pg_advisory_xact_lock(
    hashtextextended('proposal:' || auth.uid()::text || ':' || p_idempotency_key::text,0)
  );
  select * into v_existing from public.purchase_proposals
    where created_by=auth.uid() and idempotency_key=p_idempotency_key;
  if found then
    if v_existing.household_id<>p_household_id or v_existing.item_id<>p_item_id
      or v_existing.item_name<>v_item_name or v_existing.product_title<>btrim(p_product_title)
      or v_existing.retailer<>btrim(p_retailer) or v_existing.product_url<>p_product_url
      or v_existing.listed_price is distinct from p_listed_price
      or v_existing.currency_code is distinct from p_currency_code
      or v_existing.estimated_total_cents<>p_estimated_total_cents
      or v_existing.estimate_basis<>p_estimate_basis then
      raise exception 'This request key was already used for a different action.' using errcode='22023';
    end if;
    return to_jsonb(v_existing);
  end if;
  insert into public.purchase_proposals(
    household_id,item_id,item_name,created_by,created_by_name,product_title,retailer,
    product_url,listed_price,currency_code,estimated_total_cents,estimate_basis,idempotency_key
  ) values (
    p_household_id,p_item_id,v_item_name,auth.uid(),v_actor_name,btrim(p_product_title),
    btrim(p_retailer),p_product_url,p_listed_price,p_currency_code,
    p_estimated_total_cents,p_estimate_basis,p_idempotency_key
  ) returning * into v_row;
  return to_jsonb(v_row);
end;
$$;

create function public.homi_decide_purchase_proposal(
  p_household_id uuid,p_proposal_id uuid,p_decision text
)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_row public.purchase_proposals;
  v_actor_name text;
  v_member_count integer;
begin
  perform homi_private.require_member(p_household_id,true);
  if p_decision is null or p_decision not in ('approve','reject') then
    raise exception 'Choose approve or reject.' using errcode='22023';
  end if;
  select * into v_row from public.purchase_proposals
    where id=p_proposal_id and household_id=p_household_id for update;
  if not found then raise exception 'Not found' using errcode='P0002'; end if;
  if v_row.status<>'awaiting_approval' then
    raise exception 'This proposal already has a decision.' using errcode='22023';
  end if;
  select display_name into v_actor_name from public.profiles where id=auth.uid();

  if p_decision='approve' then
    select count(*) into v_member_count from public.household_members
      where household_id=p_household_id;
    if v_member_count<1 or v_member_count>5 then
      raise exception 'Household membership is not valid for an expense split.' using errcode='22023';
    end if;
    -- Whole cents only. Remainder cents go to the earliest joined members,
    -- with user_id as a stable tie-breaker; allocations always sum to the estimate.
    insert into public.expense_allocations(
      proposal_id,household_id,user_id,display_name,amount_cents
    )
    select p_proposal_id,p_household_id,ordered.user_id,ordered.display_name,
      (v_row.estimated_total_cents / v_member_count)
      + case when ordered.position <= mod(v_row.estimated_total_cents,v_member_count) then 1 else 0 end
    from (
      select hm.user_id,profile.display_name,
        row_number() over(order by hm.joined_at,hm.user_id) as position
      from public.household_members hm
      join public.profiles profile on profile.id=hm.user_id
      where hm.household_id=p_household_id
    ) ordered;
  end if;

  update public.purchase_proposals set
    status=case when p_decision='approve' then 'approved' else 'rejected' end,
    decision_at=clock_timestamp(),decision_by=auth.uid(),decision_by_name=v_actor_name
    where id=p_proposal_id and household_id=p_household_id returning * into v_row;
  insert into public.purchase_approvals(
    proposal_id,household_id,reviewer_id,reviewer_name,decision
  ) values (
    p_proposal_id,p_household_id,auth.uid(),v_actor_name,
    case when p_decision='approve' then 'approved' else 'rejected' end
  );
  return to_jsonb(v_row);
end;
$$;

create function public.homi_record_simulated_purchase(
  p_household_id uuid,p_proposal_id uuid,p_idempotency_key uuid
)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_proposal public.purchase_proposals;
  v_order public.mock_orders;
begin
  perform homi_private.require_member(p_household_id,true);
  if p_idempotency_key is null then
    raise exception 'Request key required.' using errcode='22023';
  end if;
  select * into v_proposal from public.purchase_proposals
    where id=p_proposal_id and household_id=p_household_id for update;
  if not found then raise exception 'Not found' using errcode='P0002'; end if;
  select * into v_order from public.mock_orders where proposal_id=p_proposal_id;
  if found then return to_jsonb(v_order); end if;
  if v_proposal.status<>'approved' then
    raise exception 'Only approved proposals can be recorded as simulated purchases.' using errcode='22023';
  end if;
  if exists(select 1 from public.mock_orders where created_by=auth.uid() and idempotency_key=p_idempotency_key) then
    raise exception 'This request key was already used for a different action.' using errcode='22023';
  end if;
  insert into public.mock_orders(
    proposal_id,household_id,created_by,receipt_code,total_cents,idempotency_key
  ) values (
    p_proposal_id,p_household_id,auth.uid(),
    'SIM-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),
    v_proposal.estimated_total_cents,p_idempotency_key
  ) returning * into v_order;
  update public.purchase_proposals set status='recorded_simulated'
    where id=p_proposal_id and household_id=p_household_id;
  return to_jsonb(v_order);
end;
$$;

revoke all on function public.homi_create_purchase_proposal(
  uuid,uuid,text,text,text,text,text,integer,text,uuid
) from public,anon,authenticated;
grant execute on function public.homi_create_purchase_proposal(
  uuid,uuid,text,text,text,text,text,integer,text,uuid
) to authenticated;
revoke all on function public.homi_decide_purchase_proposal(uuid,uuid,text)
  from public,anon,authenticated;
grant execute on function public.homi_decide_purchase_proposal(uuid,uuid,text)
  to authenticated;
revoke all on function public.homi_record_simulated_purchase(uuid,uuid,uuid)
  from public,anon,authenticated;
grant execute on function public.homi_record_simulated_purchase(uuid,uuid,uuid)
  to authenticated;

notify pgrst,'reload schema';
commit;

-- Read-only installation/security checks. These do not create or alter records.
select
  to_regclass('public.purchase_proposals') is not null as proposal_table_installed,
  to_regclass('public.expense_allocations') is not null as exact_split_table_installed,
  to_regclass('public.mock_orders') is not null as simulated_history_installed,
  (select bool_and(relrowsecurity) from pg_class where oid in (
    'public.purchase_proposals'::regclass,'public.purchase_approvals'::regclass,
    'public.expense_allocations'::regclass,'public.mock_orders'::regclass
  )) as all_purchase_tables_rls_enabled,
  (
    not has_table_privilege('authenticated','public.purchase_proposals','INSERT')
    and not has_table_privilege('authenticated','public.purchase_approvals','INSERT')
    and not has_table_privilege('authenticated','public.expense_allocations','INSERT')
    and not has_table_privilege('authenticated','public.mock_orders','INSERT')
  ) as direct_purchase_table_writes_blocked,
  has_function_privilege(
    'authenticated','public.homi_decide_purchase_proposal(uuid,uuid,text)','EXECUTE'
  ) as authenticated_decision_rpc_enabled,
  has_function_privilege(
    'authenticated','public.homi_record_simulated_purchase(uuid,uuid,uuid)','EXECUTE'
  ) as mock_only_order_rpc_enabled;
