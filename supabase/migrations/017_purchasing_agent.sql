-- Homi Purchasing Agent extension for Original Homi.
-- Adds sample-only product discovery and bundled, exact-proposal authorization.
-- The agent can create requests/proposals but cannot authorize or submit them.
-- Simulated submission reuses the existing proposal approval and inventory
-- receipt functions; there are no retailer, payment, Stripe, or Crossmint calls.
-- This file is for manual review and installation. It is never applied at startup.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

do $preflight$
begin
  if to_regclass('public.households') is null
    or to_regclass('public.profiles') is null
    or to_regclass('public.household_members') is null
    or to_regclass('public.inventory_items') is null
    or to_regclass('public.purchase_proposals') is null
    or to_regclass('public.purchase_approvals') is null
    or to_regclass('public.expense_allocations') is null
    or to_regclass('public.mock_orders') is null
    or to_regprocedure('homi_private.require_member(uuid,boolean)') is null
    or to_regprocedure('public.homi_decide_purchase_proposal(uuid,uuid,text)') is null
    or to_regprocedure('public.homi_record_simulated_purchase_and_update_inventory(uuid,uuid,uuid)') is null
    or to_regprocedure('public.homi_reserve_ai_request(uuid)') is null then
    raise exception 'Migration 017 stopped: required Homi inventory, purchase, household, or AI-limit objects are missing.';
  end if;
  if exists (
    select 1 from pg_class
    where oid in (
      'public.households'::regclass,
      'public.profiles'::regclass,
      'public.household_members'::regclass,
      'public.inventory_items'::regclass,
      'public.purchase_proposals'::regclass,
      'public.purchase_approvals'::regclass,
      'public.expense_allocations'::regclass,
      'public.mock_orders'::regclass
    ) and not relrowsecurity
  ) then
    raise exception 'Migration 017 stopped: RLS is not enabled on a required Homi table.';
  end if;
end;
$preflight$;

-- pgcrypto is used only to compute a SHA-256 snapshot of exact proposal data.
-- Do not relocate an extension that already exists in another schema.
do $crypto$
declare v_crypto_schema text;
begin
  select namespace.nspname into v_crypto_schema
    from pg_extension extension_row
    join pg_namespace namespace on namespace.oid=extension_row.extnamespace
   where extension_row.extname='pgcrypto';
  if v_crypto_schema is null then
    create schema if not exists extensions;
    execute 'create extension pgcrypto with schema extensions';
    select namespace.nspname into v_crypto_schema
      from pg_extension extension_row
      join pg_namespace namespace on namespace.oid=extension_row.extnamespace
     where extension_row.extname='pgcrypto';
  end if;
  if v_crypto_schema is null or to_regprocedure(
    format('%I.digest(bytea,text)',v_crypto_schema)
  ) is null then
    raise exception 'Migration 017 stopped: SHA-256 support is unavailable.';
  end if;
end;
$crypto$;

create table public.homi_agent_requests (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  requested_by uuid not null references public.profiles(id),
  requested_by_name text not null,
  original_text text not null check (length(btrim(original_text)) between 3 and 1200),
  notes text check (notes is null or length(notes) <= 1000),
  items jsonb not null default '[]'::jsonb
    check (case when jsonb_typeof(items) = 'array' then jsonb_array_length(items) <= 10 else false end),
  status text not null default 'submitted'
    check (status in ('submitted','proposed','no_match')),
  idempotency_key uuid not null,
  created_at timestamptz not null default now(),
  unique (requested_by, idempotency_key),
  unique (household_id, id)
);
create index homi_agent_requests_household_recent
  on public.homi_agent_requests(household_id, created_at desc);

create table public.homi_agent_preferences (
  household_id uuid primary key references public.households(id) on delete cascade,
  preferred_brands text[] not null default '{}',
  avoided_brands text[] not null default '{}',
  restrictions text[] not null default '{}',
  eco_friendly boolean not null default false,
  size_preference text not null default 'standard' check (length(size_preference) <= 80),
  substitution_policy text not null default 'ask'
    check (substitution_policy in ('allow','ask','never')),
  updated_at timestamptz not null default now()
);

-- Seed prices and stock are illustrative training data, not retailer offers.
create table public.homi_agent_sample_products (
  sku text primary key check (sku ~ '^[A-Z0-9-]{3,32}$'),
  name text not null check (length(btrim(name)) between 1 and 160),
  brand text not null check (length(btrim(brand)) between 1 and 80),
  category text not null check (category in
    ('cleaning','pantry','personal_care','paper_goods','pet','baby')),
  size text not null check (length(btrim(size)) between 1 and 80),
  unit_price_cents integer not null check (unit_price_cents between 1 and 500000),
  stock_status text not null check (stock_status in ('in_stock','out_of_stock')),
  units_per_package integer not null default 1 check (units_per_package between 1 and 1000),
  retailer text not null check (retailer in ('Walmart Canada','Costco Canada','Amazon.ca')),
  product_url text not null check (product_url ~ '^https://[^[:space:]]+$'),
  tags text[] not null default '{}'
);

insert into public.homi_agent_sample_products
  (sku,name,brand,category,size,unit_price_cents,stock_status,retailer,product_url,tags)
values
  ('CLN-001','Dish soap, lemon','Homi Sample','cleaning','650 mL',499,'in_stock','Walmart Canada','https://www.walmart.ca/search?q=dish%20soap%20lemon',array['lemon','cleaning']),
  ('CLN-002','Dish soap, fragrance-free','Homi Sample','cleaning','650 mL',549,'in_stock','Costco Canada','https://www.costco.ca/CatalogSearch?keyword=dish%20soap%20fragrance-free',array['fragrance-free','cleaning']),
  ('CLN-003','Laundry detergent, sensitive','Homi Sample','cleaning','1.5 L',1199,'in_stock','Amazon.ca','https://www.amazon.ca/s?k=sensitive%20laundry%20detergent',array['fragrance-free','sensitive']),
  ('CLN-004','Laundry detergent, concentrated','Homi Sample','cleaning','1.2 L',1099,'in_stock','Walmart Canada','https://www.walmart.ca/search?q=concentrated%20laundry%20detergent',array['concentrated','cleaning']),
  ('CLN-005','All-purpose cleaner','Homi Sample','cleaning','750 mL',599,'in_stock','Costco Canada','https://www.costco.ca/CatalogSearch?keyword=all-purpose%20cleaner',array['cleaning']),
  ('CLN-006','Bathroom cleaner, unscented','Homi Sample','cleaning','650 mL',649,'in_stock','Amazon.ca','https://www.amazon.ca/s?k=unscented%20bathroom%20cleaner',array['unscented','cleaning']),
  ('CLN-007','Reusable cleaning cloths','Homi Sample','cleaning','6 cloths',799,'in_stock','Walmart Canada','https://www.walmart.ca/search?q=reusable%20cleaning%20cloths',array['reusable','eco-friendly']),
  ('PAN-001','Long-grain rice','Homi Sample','pantry','2 kg',899,'in_stock','Walmart Canada','https://www.walmart.ca/search?q=long%20grain%20rice%202kg',array['pantry']),
  ('PAN-002','Pasta, penne','Homi Sample','pantry','900 g',399,'in_stock','Costco Canada','https://www.costco.ca/CatalogSearch?keyword=penne%20pasta',array['pantry']),
  ('PAN-003','Rolled oats','Homi Sample','pantry','1 kg',699,'in_stock','Amazon.ca','https://www.amazon.ca/s?k=rolled%20oats%201kg',array['pantry']),
  ('PAN-004','Canned chickpeas','Homi Sample','pantry','540 mL',199,'in_stock','Walmart Canada','https://www.walmart.ca/search?q=canned%20chickpeas',array['pantry','plant-based']),
  ('PAN-005','Tomato passata','Homi Sample','pantry','680 mL',349,'in_stock','Costco Canada','https://www.costco.ca/CatalogSearch?keyword=tomato%20passata',array['pantry']),
  ('PAN-006','Peanut butter, smooth','Homi Sample','pantry','500 g',599,'in_stock','Amazon.ca','https://www.amazon.ca/s?k=smooth%20peanut%20butter%20500g',array['pantry','contains-peanuts']),
  ('PAN-007','Vegetable broth','Homi Sample','pantry','946 mL',399,'in_stock','Walmart Canada','https://www.walmart.ca/search?q=vegetable%20broth',array['pantry','vegetarian']),
  ('PER-001','Hand soap, unscented','Homi Sample','personal_care','500 mL',499,'in_stock','Walmart Canada','https://www.walmart.ca/search?q=unscented%20hand%20soap',array['unscented']),
  ('PER-002','Shampoo, daily care','Homi Sample','personal_care','400 mL',899,'in_stock','Costco Canada','https://www.costco.ca/CatalogSearch?keyword=daily%20shampoo',array['personal-care']),
  ('PER-003','Toothpaste, fluoride','Homi Sample','personal_care','120 mL',399,'in_stock','Amazon.ca','https://www.amazon.ca/s?k=fluoride%20toothpaste',array['personal-care']),
  ('PER-004','Dental floss','Homi Sample','personal_care','50 m',299,'in_stock','Walmart Canada','https://www.walmart.ca/search?q=dental%20floss',array['personal-care']),
  ('PER-005','Body wash, sensitive skin','Homi Sample','personal_care','500 mL',799,'in_stock','Costco Canada','https://www.costco.ca/CatalogSearch?keyword=sensitive%20skin%20body%20wash',array['sensitive','personal-care']),
  ('PER-006','Cotton swabs','Homi Sample','personal_care','200 count',349,'in_stock','Amazon.ca','https://www.amazon.ca/s?k=cotton%20swabs%20200',array['personal-care']),
  ('PER-007','Hand sanitizer','Homi Sample','personal_care','250 mL',499,'in_stock','Walmart Canada','https://www.walmart.ca/search?q=hand%20sanitizer%20250ml',array['personal-care']),
  ('PAP-001','Toilet tissue, 2-ply','Homi Sample','paper_goods','12 rolls',1299,'in_stock','Walmart Canada','https://www.walmart.ca/search?q=toilet%20tissue%2012%20rolls%202%20ply',array['paper','2-ply']),
  ('PAP-002','Paper towels, absorbent','Homi Sample','paper_goods','6 rolls',1099,'in_stock','Costco Canada','https://www.costco.ca/CatalogSearch?keyword=paper%20towels%206%20rolls',array['paper']),
  ('PAP-003','Facial tissue','Homi Sample','paper_goods','6 boxes',899,'in_stock','Amazon.ca','https://www.amazon.ca/s?k=facial%20tissue%206%20boxes',array['paper']),
  ('PAP-004','Napkins, recycled','Homi Sample','paper_goods','200 count',499,'in_stock','Walmart Canada','https://www.walmart.ca/search?q=recycled%20napkins',array['paper','recycled']),
  ('PAP-005','Bathroom tissue, value pack','Homi Sample','paper_goods','24 rolls',2199,'in_stock','Costco Canada','https://www.costco.ca/CatalogSearch?keyword=bathroom%20tissue%2024%20rolls',array['paper','value-pack']),
  ('PAP-006','Kitchen paper towels','Homi Sample','paper_goods','3 rolls',699,'in_stock','Amazon.ca','https://www.amazon.ca/s?k=kitchen%20paper%20towels%203%20rolls',array['paper']),
  ('PAP-007','Recycled toilet tissue','Homi Sample','paper_goods','8 rolls',999,'in_stock','Walmart Canada','https://www.walmart.ca/search?q=recycled%20toilet%20tissue%208%20rolls',array['paper','recycled']),
  ('PET-001','Adult dog food, chicken','Homi Sample','pet','2 kg',1899,'in_stock','Walmart Canada','https://www.walmart.ca/search?q=adult%20dog%20food%20chicken%202kg',array['pet','dog']),
  ('PET-002','Cat food, salmon','Homi Sample','pet','1.5 kg',1699,'in_stock','Costco Canada','https://www.costco.ca/CatalogSearch?keyword=cat%20food%20salmon',array['pet','cat']),
  ('PET-003','Clumping cat litter','Homi Sample','pet','10 kg',1499,'in_stock','Amazon.ca','https://www.amazon.ca/s?k=clumping%20cat%20litter%2010kg',array['pet','cat']),
  ('PET-004','Dog waste bags','Homi Sample','pet','120 bags',799,'in_stock','Walmart Canada','https://www.walmart.ca/search?q=dog%20waste%20bags',array['pet','dog']),
  ('PET-005','Pet-safe floor cleaner','Homi Sample','pet','750 mL',899,'in_stock','Costco Canada','https://www.costco.ca/CatalogSearch?keyword=pet-safe%20floor%20cleaner',array['pet-safe','cleaning']),
  ('PET-006','Cat treats, chicken','Homi Sample','pet','90 g',499,'in_stock','Amazon.ca','https://www.amazon.ca/s?k=cat%20treats%20chicken',array['pet','cat']),
  ('PET-007','Dog training treats','Homi Sample','pet','300 g',999,'in_stock','Walmart Canada','https://www.walmart.ca/search?q=dog%20training%20treats',array['pet','dog']),
  ('BAB-001','Baby wipes, fragrance-free','Homi Sample','baby','80 wipes',599,'in_stock','Walmart Canada','https://www.walmart.ca/search?q=fragrance-free%20baby%20wipes',array['baby','fragrance-free']),
  ('BAB-002','Diapers, size 3','Homi Sample','baby','32 count',1499,'in_stock','Costco Canada','https://www.costco.ca/CatalogSearch?keyword=size%203%20diapers',array['baby']),
  ('BAB-003','Baby wash, gentle','Homi Sample','baby','400 mL',799,'in_stock','Amazon.ca','https://www.amazon.ca/s?k=gentle%20baby%20wash',array['baby','gentle']),
  ('BAB-004','Diaper cream','Homi Sample','baby','100 g',899,'in_stock','Walmart Canada','https://www.walmart.ca/search?q=baby%20diaper%20cream',array['baby']),
  ('BAB-005','Baby laundry detergent','Homi Sample','baby','1 L',1199,'in_stock','Costco Canada','https://www.costco.ca/CatalogSearch?keyword=baby%20laundry%20detergent',array['baby','fragrance-free']),
  ('BAB-006','Baby tissues','Homi Sample','baby','4 boxes',699,'in_stock','Amazon.ca','https://www.amazon.ca/s?k=baby%20tissues',array['baby','paper']),
  ('BAB-007','Baby shampoo, mild','Homi Sample','baby','350 mL',749,'in_stock','Walmart Canada','https://www.walmart.ca/search?q=mild%20baby%20shampoo',array['baby','gentle']);

update public.homi_agent_sample_products
   set units_per_package = case sku
     when 'PAP-001' then 12
     when 'PAP-002' then 6
     when 'PAP-003' then 6
     when 'PAP-004' then 200
     when 'PAP-005' then 24
     when 'PAP-006' then 3
     when 'PAP-007' then 8
     when 'BAB-001' then 80
     when 'BAB-002' then 32
     when 'BAB-006' then 4
     else units_per_package
   end
 where sku in (
   'PAP-001','PAP-002','PAP-003','PAP-004','PAP-005','PAP-006','PAP-007',
   'BAB-001','BAB-002','BAB-006'
 );

create table public.homi_agent_limits (
  household_id uuid primary key references public.households(id) on delete cascade,
  per_order_cents integer not null default 10000 check (per_order_cents between 1 and 10000000),
  monthly_limit_cents integer not null default 30000 check (monthly_limit_cents between 1 and 100000000),
  monthly_spent_cents integer not null default 0 check (monthly_spent_cents between 0 and 100000000),
  month_start date not null default date_trunc('month', now() at time zone 'UTC')::date,
  per_item_cents integer not null default 5000 check (per_item_cents between 1 and 10000000),
  categories_requiring_approval text[] not null default '{}',
  updated_at timestamptz not null default now()
);

create table public.homi_agent_proposals (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  request_id uuid not null,
  created_by uuid not null references public.profiles(id),
  created_by_name text not null,
  status text not null default 'pending_admin_authorization'
    check (status in ('pending_admin_authorization','authorized','rejected','expired','invalidated','submitted_simulated')),
  subtotal_cents integer not null check (subtotal_cents between 0 and 10000000),
  tax_cents integer not null check (tax_cents between 0 and 10000000),
  shipping_cents integer not null check (shipping_cents between 0 and 10000000),
  total_cents integer not null check (total_cents between 1 and 10000000),
  remaining_monthly_cents integer not null,
  rationale text not null check (length(rationale) between 1 and 2000),
  warnings text[] not null default '{}',
  proposal_hash text not null default '',
  decision_comment text,
  decision_at timestamptz,
  decision_by uuid references public.profiles(id),
  decision_by_name text,
  created_at timestamptz not null default now(),
  unique (household_id,id),
  unique (request_id),
  foreign key (household_id,request_id)
    references public.homi_agent_requests(household_id,id) on delete cascade,
  check (total_cents = subtotal_cents + tax_cents + shipping_cents),
  check ((decision_at is null) = (decision_by is null)),
  check ((decision_by is null) = (decision_by_name is null))
);
create index homi_agent_proposals_household_recent
  on public.homi_agent_proposals(household_id,created_at desc);

create table public.homi_agent_proposal_lines (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  proposal_id uuid not null,
  purchase_proposal_id uuid not null unique references public.purchase_proposals(id) on delete cascade,
  inventory_item_id uuid not null,
  sku text not null references public.homi_agent_sample_products(sku),
  name text not null,
  brand text not null,
  category text not null,
  size text not null,
  quantity integer not null check (quantity between 1 and 100),
  unit_price_cents integer not null check (unit_price_cents between 1 and 500000),
  tax_cents integer not null check (tax_cents >= 0),
  shipping_cents integer not null check (shipping_cents >= 0),
  total_cents integer not null check (total_cents > 0),
  inventory_unit text not null,
  units_per_package integer not null check (units_per_package between 1 and 1000),
  rationale text not null check (length(rationale) between 1 and 320),
  retailer text not null,
  product_url text not null check (product_url ~ '^https://[^[:space:]]+$'),
  record_idempotency_key uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now(),
  unique (proposal_id,inventory_item_id),
  foreign key (household_id,proposal_id)
    references public.homi_agent_proposals(household_id,id) on delete cascade
);
create index homi_agent_lines_proposal on public.homi_agent_proposal_lines(proposal_id);

create table public.homi_agent_authorizations (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  proposal_id uuid not null,
  proposal_hash text not null check (proposal_hash ~ '^[0-9a-f]{64}$'),
  admin_user_id uuid not null references public.profiles(id),
  admin_name text not null,
  decision text not null check (decision in ('approved','rejected')),
  comment text check (comment is null or length(comment) <= 500),
  decided_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  invalidated_at timestamptz,
  foreign key (household_id,proposal_id)
    references public.homi_agent_proposals(household_id,id) on delete cascade
);
create index homi_agent_authorizations_latest
  on public.homi_agent_authorizations(proposal_id,decided_at desc);

create table public.homi_agent_orders (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  proposal_id uuid not null unique,
  request_id uuid not null,
  receipt_code text not null unique,
  status text not null default 'simulated_confirmed'
    check (status = 'simulated_confirmed'),
  total_cents integer not null check (total_cents between 1 and 10000000),
  requester_name text not null,
  authorized_by uuid not null references public.profiles(id),
  authorized_by_name text not null,
  estimated_delivery_at timestamptz not null,
  created_at timestamptz not null default now(),
  foreign key (household_id,proposal_id)
    references public.homi_agent_proposals(household_id,id) on delete cascade,
  foreign key (household_id,request_id)
    references public.homi_agent_requests(household_id,id) on delete cascade
);
create index homi_agent_orders_household_recent
  on public.homi_agent_orders(household_id,created_at desc);

create table public.homi_agent_audit (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  actor_role text not null check (actor_role in ('admin','member','system')),
  action text not null check (action in (
    'request_created','request_parsed','proposal_created','authorization_requested',
    'admin_approved','admin_rejected','proposal_invalidated','submission_refused',
    'simulated_order_created'
  )),
  request_id uuid,
  proposal_id uuid,
  summary text not null check (length(summary) between 1 and 500),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  foreign key (household_id,request_id)
    references public.homi_agent_requests(household_id,id) on delete cascade,
  foreign key (household_id,proposal_id)
    references public.homi_agent_proposals(household_id,id) on delete cascade
);
create index homi_agent_audit_household_recent
  on public.homi_agent_audit(household_id,created_at desc);

create table homi_private.homi_agent_action_context (
  transaction_id bigint not null,
  action text not null check (action in ('decision','submit','mutation','delete_household')),
  purchase_proposal_id uuid not null,
  primary key (transaction_id,action,purchase_proposal_id)
);
-- Internal transaction-scoped authorization context. There are deliberately
-- no client policies; SECURITY DEFINER routines are owned by the table owner.
alter table homi_private.homi_agent_action_context enable row level security;
revoke all on homi_private.homi_agent_action_context from public,anon,authenticated;

alter table public.homi_agent_requests enable row level security;
alter table public.homi_agent_preferences enable row level security;
alter table public.homi_agent_sample_products enable row level security;
alter table public.homi_agent_limits enable row level security;
alter table public.homi_agent_proposals enable row level security;
alter table public.homi_agent_proposal_lines enable row level security;
alter table public.homi_agent_authorizations enable row level security;
alter table public.homi_agent_orders enable row level security;
alter table public.homi_agent_audit enable row level security;

create policy homi_agent_requests_member_read on public.homi_agent_requests
  for select to authenticated using (homi_private.is_member(household_id));
create policy homi_agent_preferences_member_read on public.homi_agent_preferences
  for select to authenticated using (homi_private.is_member(household_id));
create policy homi_agent_catalog_authenticated_read on public.homi_agent_sample_products
  for select to authenticated using (auth.uid() is not null);
create policy homi_agent_limits_member_read on public.homi_agent_limits
  for select to authenticated using (homi_private.is_member(household_id));
create policy homi_agent_proposals_member_read on public.homi_agent_proposals
  for select to authenticated using (homi_private.is_member(household_id));
create policy homi_agent_lines_member_read on public.homi_agent_proposal_lines
  for select to authenticated using (homi_private.is_member(household_id));
create policy homi_agent_authorizations_member_read on public.homi_agent_authorizations
  for select to authenticated using (homi_private.is_member(household_id));
create policy homi_agent_orders_member_read on public.homi_agent_orders
  for select to authenticated using (homi_private.is_member(household_id));
create policy homi_agent_audit_member_read on public.homi_agent_audit
  for select to authenticated using (homi_private.is_member(household_id));

revoke all on public.homi_agent_requests,public.homi_agent_preferences,
  public.homi_agent_sample_products,public.homi_agent_limits,
  public.homi_agent_proposals,public.homi_agent_proposal_lines,
  public.homi_agent_authorizations,public.homi_agent_orders,
  public.homi_agent_audit from public,anon,authenticated;
grant select on public.homi_agent_requests,public.homi_agent_preferences,
  public.homi_agent_sample_products,public.homi_agent_limits,
  public.homi_agent_proposals,public.homi_agent_proposal_lines,
  public.homi_agent_authorizations,public.homi_agent_orders,
  public.homi_agent_audit to authenticated;

create or replace function homi_private.homi_agent_sha256(p_value text)
returns text
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare v_schema text; v_hash text;
begin
  select namespace.nspname into v_schema
    from pg_extension extension_row
    join pg_namespace namespace on namespace.oid=extension_row.extnamespace
   where extension_row.extname='pgcrypto';
  if v_schema is null or to_regprocedure(
    format('%I.digest(bytea,text)',v_schema)
  ) is null then
    raise exception 'SHA-256 support is not installed.' using errcode='55000';
  end if;
  execute format(
    'select encode(%I.digest(convert_to($1, ''UTF8''), ''sha256''), ''hex'')',
    v_schema
  ) into v_hash using p_value;
  return v_hash;
end;
$$;

create function homi_private.homi_agent_proposal_snapshot(p_proposal_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog
as $$
  select jsonb_build_object(
    'subtotal_cents', proposal.subtotal_cents,
    'tax_cents', proposal.tax_cents,
    'shipping_cents', proposal.shipping_cents,
    'total_cents', proposal.total_cents,
    'rationale', proposal.rationale,
    'warnings', proposal.warnings,
    'lines', coalesce(lines.snapshot, '[]'::jsonb)
  )
  from public.homi_agent_proposals proposal
  left join lateral (
    select jsonb_agg(jsonb_build_object(
      'line_id', line.id,
      'purchase_proposal_id', line.purchase_proposal_id,
      'inventory_item_id', line.inventory_item_id,
      'sku', line.sku,
      'name', line.name,
      'brand', line.brand,
      'category', line.category,
      'size', line.size,
      'quantity', line.quantity,
      'unit_price_cents', line.unit_price_cents,
      'tax_cents', line.tax_cents,
      'shipping_cents', line.shipping_cents,
      'total_cents', line.total_cents,
      'inventory_unit', line.inventory_unit,
      'units_per_package', line.units_per_package,
      'catalog_units_per_package', product.units_per_package,
      'rationale', line.rationale,
      'retailer', line.retailer,
      'product_url', line.product_url,
      'purchase_row', jsonb_build_object(
        'product_title', purchase.product_title,
        'retailer', purchase.retailer,
        'product_url', purchase.product_url,
        'total_cents', purchase.estimated_total_cents,
        'package_count', purchase.package_count,
        'units_per_package', purchase.units_per_package
      )
    ) order by line.id) as snapshot
    from public.homi_agent_proposal_lines line
    join public.purchase_proposals purchase on purchase.id=line.purchase_proposal_id
    join public.homi_agent_sample_products product on product.sku=line.sku
    where line.proposal_id=proposal.id
  ) lines on true
  where proposal.id=p_proposal_id;
$$;

create function homi_private.homi_agent_proposal_hash(p_proposal_id uuid)
returns text language sql stable security definer set search_path = pg_catalog as $$
  select homi_private.homi_agent_sha256(
    homi_private.homi_agent_proposal_snapshot(p_proposal_id)::text
  );
$$;

create function homi_private.homi_agent_audit(
  p_household_id uuid,p_action text,p_summary text,
  p_request_id uuid default null,p_proposal_id uuid default null,
  p_details jsonb default '{}'::jsonb
)
returns void language plpgsql security definer set search_path = pg_catalog as $$
declare v_actor uuid := auth.uid(); v_role text;
begin
  select role into v_role from public.household_members
   where household_id=p_household_id and user_id=v_actor;
  insert into public.homi_agent_audit(
    household_id,actor_id,actor_role,action,request_id,proposal_id,summary,details
  ) values (
    p_household_id,v_actor,coalesce(v_role,'system'),p_action,p_request_id,
    p_proposal_id,left(p_summary,500),coalesce(p_details,'{}'::jsonb)
  );
end;
$$;

create function homi_private.homi_agent_invalidate_proposal(p_proposal_id uuid)
returns void language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_proposal public.homi_agent_proposals;
  v_line public.homi_agent_proposal_lines;
  v_item public.inventory_items;
  v_limits public.homi_agent_limits;
  v_new_hash text;
  v_line_count integer;
  v_subtotal integer;
  v_tax integer;
  v_shipping integer;
  v_total integer;
begin
  select * into v_proposal from public.homi_agent_proposals
   where id=p_proposal_id for update;
  if not found then return; end if;
  if v_proposal.status='submitted_simulated' then
    raise exception 'A completed simulated order cannot be edited.' using errcode='22023';
  end if;
  update public.homi_agent_authorizations
    set invalidated_at=coalesce(invalidated_at,clock_timestamp())
    where proposal_id=p_proposal_id and decision='approved'
      and used_at is null and invalidated_at is null;
  delete from public.expense_allocations
   where proposal_id in (
     select purchase_proposal_id from public.homi_agent_proposal_lines
      where proposal_id=p_proposal_id
   );
  delete from public.purchase_approvals
   where proposal_id in (
     select purchase_proposal_id from public.homi_agent_proposal_lines
      where proposal_id=p_proposal_id
   );
  select count(*) into v_line_count
    from public.homi_agent_proposal_lines where proposal_id=p_proposal_id;
  if v_line_count=0 then
    update public.homi_agent_proposals
       set status='invalidated',decision_at=null,decision_by=null,decision_by_name=null,
           decision_comment=null,proposal_hash=''
     where id=p_proposal_id;
    perform homi_private.homi_agent_audit(
      v_proposal.household_id,'proposal_invalidated',
      'A proposal lost all line items and must be recreated.',
      v_proposal.request_id,p_proposal_id
    );
    return;
  end if;

  for v_line in
    select * from public.homi_agent_proposal_lines
     where proposal_id=p_proposal_id order by id
  loop
    select * into v_item from public.inventory_items
     where id=v_line.inventory_item_id and household_id=v_proposal.household_id;
    if not found then
      update public.homi_agent_proposals
         set status='invalidated',decision_at=null,decision_by=null,decision_by_name=null,
             decision_comment=null,proposal_hash=''
       where id=p_proposal_id;
      perform homi_private.homi_agent_audit(
        v_proposal.household_id,'proposal_invalidated',
        'A proposal inventory item is no longer available and must be recreated.',
        v_proposal.request_id,p_proposal_id
      );
      return;
    end if;
    insert into homi_private.homi_agent_action_context(
      transaction_id,action,purchase_proposal_id
    ) values (txid_current(),'mutation',v_line.purchase_proposal_id)
    on conflict do nothing;
    update public.purchase_proposals set
      item_id=v_line.inventory_item_id,item_name=v_item.name,
      product_title='[Homi sample] '||v_line.name,retailer=v_line.retailer,
      product_url=v_line.product_url,estimated_total_cents=v_line.total_cents,
      package_count=v_line.quantity,units_per_package=v_line.units_per_package,
      inventory_unit=v_line.inventory_unit,status='awaiting_approval',
      decision_at=null,decision_by=null,decision_by_name=null
     where id=v_line.purchase_proposal_id and household_id=v_proposal.household_id;
    delete from homi_private.homi_agent_action_context
     where transaction_id=txid_current() and action='mutation'
       and purchase_proposal_id=v_line.purchase_proposal_id;
  end loop;

  select
    coalesce(sum(line.unit_price_cents::bigint*line.quantity),0)::integer,
    coalesce(sum(line.tax_cents::bigint),0)::integer,
    coalesce(sum(line.shipping_cents::bigint),0)::integer,
    coalesce(sum(line.total_cents::bigint),0)::integer
    into v_subtotal,v_tax,v_shipping,v_total
    from public.homi_agent_proposal_lines line
   where line.proposal_id=p_proposal_id;
  select * into v_limits from public.homi_agent_limits
   where household_id=v_proposal.household_id;
  update public.homi_agent_proposals
     set status='pending_admin_authorization',
         subtotal_cents=v_subtotal,tax_cents=v_tax,shipping_cents=v_shipping,
         total_cents=v_total,
         remaining_monthly_cents=greatest(0,v_limits.monthly_limit_cents
           -case
              when v_limits.month_start=date_trunc('month',clock_timestamp() at time zone 'UTC')::date
              then v_limits.monthly_spent_cents
              else 0
            end-v_total),
         decision_at=null,decision_by=null,decision_by_name=null,
         decision_comment=null
   where id=p_proposal_id;
  v_new_hash := homi_private.homi_agent_proposal_hash(p_proposal_id);
  update public.homi_agent_proposals set proposal_hash=v_new_hash
   where id=p_proposal_id;
  perform homi_private.homi_agent_audit(
    v_proposal.household_id,'proposal_invalidated',
    'A proposal detail changed; prior authorization was invalidated.',
    v_proposal.request_id,p_proposal_id
  );
end;
$$;

create function homi_private.homi_agent_line_prepare_update()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_product public.homi_agent_sample_products;
  v_item public.inventory_items;
begin
  if new.id is distinct from old.id
    or new.household_id is distinct from old.household_id
    or new.proposal_id is distinct from old.proposal_id
    or new.purchase_proposal_id is distinct from old.purchase_proposal_id
    or new.created_at is distinct from old.created_at then
    raise exception 'A proposal line cannot be moved to another request or household.' using errcode='22023';
  end if;
  select * into v_product from public.homi_agent_sample_products where sku=new.sku;
  if not found then
    raise exception 'A proposal line must use a saved sample product.' using errcode='22023';
  end if;
  select * into v_item from public.inventory_items
   where id=new.inventory_item_id and household_id=new.household_id;
  if not found then
    raise exception 'A proposal inventory item is no longer available.' using errcode='22023';
  end if;
  new.name := v_product.name;
  new.brand := v_product.brand;
  new.category := v_product.category;
  new.size := v_product.size;
  new.unit_price_cents := v_product.unit_price_cents;
  new.units_per_package := v_product.units_per_package;
  new.retailer := v_product.retailer;
  new.product_url := v_product.product_url;
  new.inventory_unit := v_item.unit;
  new.tax_cents := round(new.unit_price_cents*0.05)::integer*new.quantity;
  new.shipping_cents := 150*new.quantity;
  new.total_cents := (new.unit_price_cents+round(new.unit_price_cents*0.05)::integer+150)*new.quantity;
  return new;
end;
$$;
create trigger homi_agent_line_prepare_change
  before update on public.homi_agent_proposal_lines
  for each row execute function homi_private.homi_agent_line_prepare_update();

create function homi_private.homi_agent_line_invalidation_trigger()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
begin
  if tg_op='UPDATE' and (
    old.inventory_item_id is distinct from new.inventory_item_id
    or old.sku is distinct from new.sku
    or old.name is distinct from new.name
    or old.brand is distinct from new.brand
    or old.category is distinct from new.category
    or old.size is distinct from new.size
    or old.quantity is distinct from new.quantity
    or old.unit_price_cents is distinct from new.unit_price_cents
    or old.tax_cents is distinct from new.tax_cents
    or old.shipping_cents is distinct from new.shipping_cents
    or old.total_cents is distinct from new.total_cents
    or old.inventory_unit is distinct from new.inventory_unit
    or old.units_per_package is distinct from new.units_per_package
    or old.rationale is distinct from new.rationale
    or old.retailer is distinct from new.retailer
    or old.product_url is distinct from new.product_url
  ) then
    perform homi_private.homi_agent_invalidate_proposal(old.proposal_id);
  elsif tg_op='DELETE' then
    if not exists (
      select 1 from homi_private.homi_agent_action_context context
       where context.transaction_id=txid_current()
         and context.purchase_proposal_id=old.purchase_proposal_id
         and context.action='delete_household'
    ) then
      perform homi_private.homi_agent_invalidate_proposal(old.proposal_id);
    end if;
    insert into homi_private.homi_agent_action_context(
      transaction_id,action,purchase_proposal_id
    ) values (txid_current(),'mutation',old.purchase_proposal_id)
    on conflict do nothing;
    delete from public.purchase_proposals
     where id=old.purchase_proposal_id;
    delete from homi_private.homi_agent_action_context
     where transaction_id=txid_current() and action='mutation'
       and purchase_proposal_id=old.purchase_proposal_id;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;
create trigger homi_agent_line_change_invalidates
  after update or delete on public.homi_agent_proposal_lines
  for each row execute function homi_private.homi_agent_line_invalidation_trigger();

create function homi_private.homi_agent_purchase_row_guard()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
declare v_agent_proposal_id uuid;
begin
  if tg_op<>'UPDATE' then
    if tg_op='DELETE' then return old; end if;
    return new;
  end if;
  if old.product_title is not distinct from new.product_title
    and old.retailer is not distinct from new.retailer
    and old.product_url is not distinct from new.product_url
    and old.estimated_total_cents is not distinct from new.estimated_total_cents
    and old.package_count is not distinct from new.package_count
    and old.units_per_package is not distinct from new.units_per_package
    and old.item_name is not distinct from new.item_name
    and old.inventory_unit is not distinct from new.inventory_unit then
    return new;
  end if;
  select line.proposal_id into v_agent_proposal_id
    from public.homi_agent_proposal_lines line
   where line.purchase_proposal_id=old.id;
  if v_agent_proposal_id is null then return new; end if;
  if exists (
    select 1 from homi_private.homi_agent_action_context context
     where context.transaction_id=txid_current()
       and context.purchase_proposal_id=old.id
        and context.action in ('decision','mutation')
  ) then
    return new;
  end if;
  raise exception 'Purchasing Agent line details can only be changed through the saved proposal.' using errcode='22023';
end;
$$;
create trigger homi_agent_purchase_row_change_invalidates
  after update of product_title,retailer,product_url,estimated_total_cents,
    package_count,units_per_package,item_name,inventory_unit
  on public.purchase_proposals
  for each row execute function homi_private.homi_agent_purchase_row_guard();

-- Replace the existing decision RPC with its same behavior plus a guard: a
-- bundled agent line can only be decided through the parent proposal RPC.
create or replace function public.homi_decide_purchase_proposal(
  p_household_id uuid,p_proposal_id uuid,p_decision text
)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_row public.purchase_proposals;
  v_actor_name text;
  v_member_count integer;
  v_agent_proposal_id uuid;
begin
  perform homi_private.require_member(p_household_id,true);
  if p_decision is null or p_decision not in ('approve','reject') then
    raise exception 'Choose approve or reject.' using errcode='22023';
  end if;
  select * into v_row from public.purchase_proposals
    where id=p_proposal_id and household_id=p_household_id for update;
  if not found then raise exception 'Not found' using errcode='P0002'; end if;
  select proposal_id into v_agent_proposal_id
    from public.homi_agent_proposal_lines where purchase_proposal_id=p_proposal_id;
  if v_agent_proposal_id is not null and not exists (
    select 1 from homi_private.homi_agent_action_context context
     where context.transaction_id=txid_current()
       and context.purchase_proposal_id=p_proposal_id
       and context.action='decision'
  ) then
    raise exception 'This line belongs to a bundled Purchasing Agent proposal. Use the group authorization controls.'
      using errcode='22023';
  end if;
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

-- Keep ordinary simulated receipts unchanged, but prevent single-line submission
-- from bypassing an agent bundle's authorization.
create or replace function public.homi_record_simulated_purchase_and_update_inventory(
  p_household_id uuid,p_proposal_id uuid,p_idempotency_key uuid
)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_proposal public.purchase_proposals;
  v_order public.mock_orders;
  v_item public.inventory_items;
  v_inventory_delta integer;
  v_receipt_code text;
begin
  perform homi_private.require_member(p_household_id,true);
  if p_idempotency_key is null then
    raise exception 'Request key required.' using errcode='22023';
  end if;
  select * into v_proposal from public.purchase_proposals
    where id=p_proposal_id and household_id=p_household_id for update;
  if not found then raise exception 'Not found' using errcode='P0002'; end if;
  if exists(select 1 from public.homi_agent_proposal_lines where purchase_proposal_id=p_proposal_id)
    and not exists (
      select 1 from homi_private.homi_agent_action_context context
       where context.transaction_id=txid_current()
         and context.purchase_proposal_id=p_proposal_id
         and context.action='submit'
    ) then
    raise exception 'This line belongs to a bundled Purchasing Agent proposal. Use the group submission controls.'
      using errcode='22023';
  end if;
  select * into v_order from public.mock_orders where proposal_id=p_proposal_id;
  if found then return to_jsonb(v_order); end if;
  if v_proposal.status<>'approved' then
    raise exception 'Only approved proposals can be recorded as simulated purchases.' using errcode='22023';
  end if;
  select * into v_item from public.inventory_items
    where id=v_proposal.item_id and household_id=p_household_id for update;
  if not found then
    raise exception 'This inventory item is no longer available. Recreate it before recording the purchase.' using errcode='22023';
  end if;
  if v_item.name is distinct from v_proposal.item_name
    or v_item.unit is distinct from v_proposal.inventory_unit then
    raise exception 'The inventory item name or unit changed after this proposal. Create a new proposal before recording it.' using errcode='22023';
  end if;
  v_inventory_delta := v_proposal.package_count * v_proposal.units_per_package;
  if v_inventory_delta < 1 or v_item.quantity + v_inventory_delta > 100000 then
    raise exception 'This purchase would exceed the maximum inventory quantity.' using errcode='22023';
  end if;
  update public.inventory_items
    set quantity=quantity+v_inventory_delta,
        running_low=case when quantity+v_inventory_delta>low_threshold then false else running_low end,
        version=version+1,updated_at=clock_timestamp()
    where id=v_item.id and household_id=p_household_id returning * into v_item;
  v_receipt_code := 'SIM-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,10));
  insert into public.mock_orders(
    proposal_id,household_id,created_by,receipt_code,total_cents,status,
    idempotency_key,inventory_units_added,inventory_unit
  ) values (
    p_proposal_id,p_household_id,auth.uid(),v_receipt_code,
    v_proposal.estimated_total_cents,'simulated',p_idempotency_key,
    v_inventory_delta,v_proposal.inventory_unit
  ) returning * into v_order;
  update public.purchase_proposals set status='recorded_simulated'
   where id=p_proposal_id and household_id=p_household_id;
  perform homi_private.log_event(
    v_item,'updated',v_inventory_delta,p_idempotency_key,
    jsonb_build_object(
      'source','simulated_purchase','proposal_id',p_proposal_id,
      'package_count',v_proposal.package_count,'units_per_package',v_proposal.units_per_package,
      'inventory_units_added',v_inventory_delta,'inventory_unit',v_proposal.inventory_unit,
      'inventory_item',to_jsonb(v_item)
    )
  );
  return to_jsonb(v_order);
end;
$$;
create or replace function public.homi_record_simulated_purchase(
  p_household_id uuid,p_proposal_id uuid,p_idempotency_key uuid
)
returns jsonb language sql security definer set search_path = pg_catalog as $$
  select public.homi_record_simulated_purchase_and_update_inventory(
    p_household_id,p_proposal_id,p_idempotency_key
  );
$$;

create function public.homi_agent_record_request(
  p_household_id uuid,p_original_text text,p_idempotency_key uuid
)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare v_request public.homi_agent_requests; v_name text;
begin
  perform homi_private.require_member(p_household_id);
  if p_original_text is null or length(btrim(p_original_text)) not between 3 and 1200
    or p_idempotency_key is null then
    raise exception 'Request text or retry key is invalid.' using errcode='22023';
  end if;
  select display_name into v_name from public.profiles where id=auth.uid();
  perform pg_advisory_xact_lock(hashtextextended('agent-request:'||auth.uid()::text||':'||p_idempotency_key::text,0));
  select * into v_request from public.homi_agent_requests
   where requested_by=auth.uid() and idempotency_key=p_idempotency_key;
  if found then
    if v_request.household_id<>p_household_id
      or v_request.original_text<>btrim(p_original_text) then
      raise exception 'This request key was already used for a different action.' using errcode='22023';
    end if;
    return jsonb_build_object('request',to_jsonb(v_request),'duplicate',true);
  end if;
  insert into public.homi_agent_preferences(household_id) values(p_household_id)
    on conflict(household_id) do nothing;
  insert into public.homi_agent_limits(household_id) values(p_household_id)
    on conflict(household_id) do nothing;
  insert into public.homi_agent_requests(
    household_id,requested_by,requested_by_name,original_text,idempotency_key
  ) values (
    p_household_id,auth.uid(),coalesce(v_name,'Roommate'),btrim(p_original_text),p_idempotency_key
  ) returning * into v_request;
  perform homi_private.homi_agent_audit(
    p_household_id,'request_created','A household member submitted a replenishment request.',v_request.id
  );
  return jsonb_build_object('request',to_jsonb(v_request),'duplicate',false);
end;
$$;

create function public.homi_agent_set_request_items(
  p_household_id uuid,p_request_id uuid,p_items jsonb,p_notes text,p_status text
)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare v_request public.homi_agent_requests;
begin
  perform homi_private.require_member(p_household_id);
  if jsonb_typeof(p_items)<>'array' then
    raise exception 'Request details are invalid.' using errcode='22023';
  end if;
  if jsonb_array_length(p_items)>10
    or p_status not in ('submitted','proposed','no_match')
    or (p_notes is not null and length(p_notes)>1000) then
    raise exception 'Request details are invalid.' using errcode='22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) as item(value)
     where jsonb_typeof(value)<>'object'
       or coalesce(length(btrim(value->>'name')),0) not between 1 and 80
        or case
             when coalesce(value->>'quantity','') ~ '^[0-9]{1,3}$'
             then (value->>'quantity')::integer not between 1 and 100
             else true
           end
       or coalesce(value->>'urgency','normal') not in ('low','normal','urgent')
  ) then
    raise exception 'Request details are invalid.' using errcode='22023';
  end if;
  update public.homi_agent_requests
     set items=p_items,notes=p_notes,status=p_status
   where id=p_request_id and household_id=p_household_id and requested_by=auth.uid()
   returning * into v_request;
  if not found then raise exception 'Not found' using errcode='P0002'; end if;
  perform homi_private.homi_agent_audit(
    p_household_id,'request_parsed','The request was parsed into structured replenishment items.',
    p_request_id,null,jsonb_build_object('item_count',jsonb_array_length(p_items))
  );
  return to_jsonb(v_request);
end;
$$;

create function public.homi_agent_create_proposal(
  p_household_id uuid,p_request_id uuid,p_lines jsonb,p_rationale text,p_warnings text[] default '{}'
)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_request public.homi_agent_requests;
  v_limits public.homi_agent_limits;
  v_preferences public.homi_agent_preferences;
  v_proposal public.homi_agent_proposals;
  v_product public.homi_agent_sample_products;
  v_item public.inventory_items;
  v_line jsonb;
  v_sku text;
  v_item_id uuid;
  v_quantity integer;
  v_rationale text;
  v_units_per_package integer;
  v_tax_per_package integer;
  v_shipping_per_package integer := 150;
  v_line_total integer;
  v_subtotal integer := 0;
  v_tax integer := 0;
  v_shipping integer := 0;
  v_total integer := 0;
  v_remaining integer;
  v_name text;
  v_child public.purchase_proposals;
  v_line_id uuid;
begin
  perform homi_private.require_member(p_household_id);
  if jsonb_typeof(p_lines)<>'array' then
    raise exception 'The proposed order needs 1 to 10 valid products.' using errcode='22023';
  end if;
  if jsonb_array_length(p_lines) not between 1 and 10
    or p_rationale is null or length(btrim(p_rationale)) not between 1 and 2000 then
    raise exception 'The proposed order needs 1 to 10 valid products.' using errcode='22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_lines) as line(value)
     where jsonb_typeof(value)<>'object'
       or coalesce(length(btrim(value->>'sku')),0) not between 3 and 32
        or case
             when coalesce(value->>'quantity','') ~ '^[0-9]{1,3}$'
             then (value->>'quantity')::integer not between 1 and 100
             else true
           end
       or coalesce(length(btrim(value->>'rationale')),0) not between 1 and 320
       or coalesce(length(btrim(value->>'inventory_item_id')),0)=0
  ) or (
    select count(distinct value->>'inventory_item_id') from jsonb_array_elements(p_lines)
  )<>jsonb_array_length(p_lines) then
    raise exception 'The proposed order needs 1 to 10 valid products.' using errcode='22023';
  end if;
  select * into v_request from public.homi_agent_requests
   where id=p_request_id and household_id=p_household_id and requested_by=auth.uid()
   for update;
  if not found then raise exception 'Not found' using errcode='P0002'; end if;
  if exists(select 1 from public.homi_agent_proposals where request_id=p_request_id) then
    raise exception 'This request already has a proposal. Submit a new request to revise it.' using errcode='22023';
  end if;
  insert into public.homi_agent_limits(household_id) values(p_household_id)
    on conflict(household_id) do nothing;
  insert into public.homi_agent_preferences(household_id) values(p_household_id)
    on conflict(household_id) do nothing;
  select * into v_limits from public.homi_agent_limits where household_id=p_household_id for update;
  select * into v_preferences from public.homi_agent_preferences where household_id=p_household_id;
  if v_limits.month_start<>date_trunc('month',clock_timestamp() at time zone 'UTC')::date then
    update public.homi_agent_limits set
      month_start=date_trunc('month',clock_timestamp() at time zone 'UTC')::date,
      monthly_spent_cents=0,updated_at=clock_timestamp()
     where household_id=p_household_id returning * into v_limits;
  end if;
  select display_name into v_name from public.profiles where id=auth.uid();

  for v_line in select value from jsonb_array_elements(p_lines) loop
    v_sku := v_line->>'sku';
    begin
      v_item_id := (v_line->>'inventory_item_id')::uuid;
      v_quantity := (v_line->>'quantity')::integer;
    exception when others then
      raise exception 'The proposed order needs valid item IDs and quantities.' using errcode='22023';
    end;
    v_rationale := btrim(v_line->>'rationale');
    select * into v_product from public.homi_agent_sample_products
     where sku=v_sku and stock_status='in_stock';
    if not found then
      raise exception 'A selected sample product is no longer available.' using errcode='22023';
    end if;
    select * into v_item from public.inventory_items
     where id=v_item_id and household_id=p_household_id for update;
    if not found then raise exception 'Not found' using errcode='P0002'; end if;
    if exists (
      select 1 from unnest(v_preferences.avoided_brands) as avoided(brand)
       where lower(avoided.brand)=lower(v_product.brand)
    ) or exists (
      select 1 from unnest(v_preferences.restrictions) as restriction(value)
      join unnest(v_product.tags) as tag(value) on lower(tag.value)=lower(restriction.value)
    ) then
      raise exception 'A selected sample product conflicts with household preferences.' using errcode='22023';
    end if;
    if v_product.unit_price_cents>v_limits.per_item_cents then
      raise exception 'A product exceeds the household per-item spending limit.' using errcode='22023';
    end if;
    v_units_per_package := v_product.units_per_package;
    v_tax_per_package := round(v_product.unit_price_cents * 0.05)::integer;
    v_line_total := (v_product.unit_price_cents + v_tax_per_package + v_shipping_per_package) * v_quantity;
    v_subtotal := v_subtotal + v_product.unit_price_cents * v_quantity;
    v_tax := v_tax + v_tax_per_package * v_quantity;
    v_shipping := v_shipping + v_shipping_per_package * v_quantity;
    v_total := v_total + v_line_total;
  end loop;

  v_remaining := greatest(0,v_limits.monthly_limit_cents-v_limits.monthly_spent_cents);
  if v_total>v_remaining then
    raise exception 'The proposal exceeds the remaining household monthly spending limit.' using errcode='22023';
  end if;
  if v_total>v_limits.per_order_cents then
    raise exception 'The proposed total exceeds the household per-order spending limit.' using errcode='22023';
  end if;
  if v_total>10000000 then
    raise exception 'The proposed total exceeds the supported CAD limit.' using errcode='22023';
  end if;
  insert into public.homi_agent_proposals(
    household_id,request_id,created_by,created_by_name,status,subtotal_cents,
    tax_cents,shipping_cents,total_cents,remaining_monthly_cents,rationale,warnings
  ) values (
    p_household_id,p_request_id,auth.uid(),coalesce(v_name,'Roommate'),
     'pending_admin_authorization',v_subtotal,v_tax,v_shipping,v_total,
     greatest(0,v_remaining-v_total),
    btrim(p_rationale),coalesce(p_warnings,'{}')
  ) returning * into v_proposal;

  for v_line in select value from jsonb_array_elements(p_lines) loop
    v_sku := v_line->>'sku';
    v_item_id := (v_line->>'inventory_item_id')::uuid;
    v_quantity := (v_line->>'quantity')::integer;
    v_rationale := btrim(v_line->>'rationale');
    select * into v_product from public.homi_agent_sample_products
     where sku=v_sku and stock_status='in_stock';
    select * into v_item from public.inventory_items
     where id=v_item_id and household_id=p_household_id;
    v_units_per_package := v_product.units_per_package;
    v_tax_per_package := round(v_product.unit_price_cents * 0.05)::integer;
    v_line_total := (v_product.unit_price_cents + v_tax_per_package + v_shipping_per_package) * v_quantity;
    insert into public.purchase_proposals(
      household_id,item_id,item_name,created_by,created_by_name,product_title,retailer,
      product_url,listed_price,currency_code,estimated_total_cents,estimate_basis,
      package_count,units_per_package,inventory_unit,idempotency_key
    ) values (
      p_household_id,v_item.id,v_item.name,auth.uid(),coalesce(v_name,'Roommate'),
      '[Homi sample] '||v_product.name,v_product.retailer,v_product.product_url,
      null,'CAD',v_line_total,'household_estimate',v_quantity,v_units_per_package,
      v_item.unit,gen_random_uuid()
    ) returning * into v_child;
    insert into public.homi_agent_proposal_lines(
      household_id,proposal_id,purchase_proposal_id,inventory_item_id,sku,name,brand,
      category,size,quantity,unit_price_cents,tax_cents,shipping_cents,total_cents,
      inventory_unit,units_per_package,rationale,retailer,product_url
    ) values (
      p_household_id,v_proposal.id,v_child.id,v_item.id,v_product.sku,v_product.name,
      v_product.brand,v_product.category,v_product.size,v_quantity,
      v_product.unit_price_cents,v_tax_per_package*v_quantity,
      v_shipping_per_package*v_quantity,v_line_total,v_item.unit,
      v_units_per_package,v_rationale,v_product.retailer,v_product.product_url
    ) returning id into v_line_id;
  end loop;

  update public.homi_agent_proposals
     set proposal_hash=homi_private.homi_agent_proposal_hash(v_proposal.id)
   where id=v_proposal.id returning * into v_proposal;
  update public.homi_agent_requests set status='proposed'
   where id=p_request_id and household_id=p_household_id;
  perform homi_private.homi_agent_audit(
    p_household_id,'proposal_created','The agent created a sample-only proposal.',
    p_request_id,v_proposal.id,jsonb_build_object('line_count',jsonb_array_length(p_lines),'total_cents',v_total)
  );
  perform homi_private.homi_agent_audit(
    p_household_id,'authorization_requested','The proposal is awaiting an administrator decision.',
    p_request_id,v_proposal.id,jsonb_build_object('proposal_hash',v_proposal.proposal_hash)
  );
  return to_jsonb(v_proposal);
end;
$$;

create function public.homi_agent_decide_proposal(
  p_household_id uuid,p_proposal_id uuid,p_decision text,p_comment text default null
)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_proposal public.homi_agent_proposals;
  v_line public.homi_agent_proposal_lines;
  v_limits public.homi_agent_limits;
  v_auth_id uuid;
  v_admin_name text;
  v_hash text;
begin
  perform homi_private.require_member(p_household_id,true);
  if p_decision is null or p_decision not in ('approve','reject') or (p_comment is not null and length(p_comment)>500) then
    raise exception 'Choose approve or reject and use a short comment.' using errcode='22023';
  end if;
  select * into v_proposal from public.homi_agent_proposals
   where id=p_proposal_id and household_id=p_household_id for update;
  if not found then raise exception 'Not found' using errcode='P0002'; end if;
  if v_proposal.status<>'pending_admin_authorization' then
    raise exception 'This proposal is no longer awaiting an administrator decision.' using errcode='22023';
  end if;
  v_hash := homi_private.homi_agent_proposal_hash(p_proposal_id);
  if v_hash is distinct from v_proposal.proposal_hash then
    perform homi_private.homi_agent_invalidate_proposal(p_proposal_id);
    return jsonb_build_object('refused',true,'reason','Proposal details changed; review the refreshed proposal before authorizing.');
  end if;
   if p_decision='approve' then
     select * into v_limits from public.homi_agent_limits
      where household_id=p_household_id for update;
     if not found then
       raise exception 'Household spending limits are unavailable.' using errcode='22023';
     end if;
     if v_limits.month_start<>date_trunc('month',clock_timestamp() at time zone 'UTC')::date then
       update public.homi_agent_limits set
         month_start=date_trunc('month',clock_timestamp() at time zone 'UTC')::date,
         monthly_spent_cents=0,updated_at=clock_timestamp()
        where household_id=p_household_id returning * into v_limits;
     end if;
     if v_proposal.total_cents>v_limits.per_order_cents then
       raise exception 'The proposed total exceeds the household per-order spending limit.' using errcode='22023';
     end if;
     if v_proposal.total_cents>greatest(0,v_limits.monthly_limit_cents-v_limits.monthly_spent_cents) then
       raise exception 'The proposed total exceeds the remaining household monthly spending limit.' using errcode='22023';
     end if;
  end if;
  select display_name into v_admin_name from public.profiles where id=auth.uid();
  insert into public.homi_agent_authorizations(
    household_id,proposal_id,proposal_hash,admin_user_id,admin_name,decision,
    comment,expires_at
  ) values (
    p_household_id,p_proposal_id,v_hash,auth.uid(),coalesce(v_admin_name,'Administrator'),
    case when p_decision='approve' then 'approved' else 'rejected' end,
    nullif(btrim(p_comment),''),clock_timestamp()+interval '24 hours'
  ) returning id into v_auth_id;

  for v_line in
    select * from public.homi_agent_proposal_lines
     where proposal_id=p_proposal_id order by id
  loop
    insert into homi_private.homi_agent_action_context(
      transaction_id,action,purchase_proposal_id
    ) values (txid_current(),'decision',v_line.purchase_proposal_id);
    perform public.homi_decide_purchase_proposal(
      p_household_id,v_line.purchase_proposal_id,p_decision
    );
    delete from homi_private.homi_agent_action_context
      where transaction_id=txid_current() and action='decision'
        and purchase_proposal_id=v_line.purchase_proposal_id;
  end loop;

  update public.homi_agent_proposals set
    status=case when p_decision='approve' then 'authorized' else 'rejected' end,
    decision_at=clock_timestamp(),decision_by=auth.uid(),
    decision_by_name=coalesce(v_admin_name,'Administrator'),
    decision_comment=nullif(btrim(p_comment),'')
   where id=p_proposal_id returning * into v_proposal;
  perform homi_private.homi_agent_audit(
    p_household_id,
    case when p_decision='approve' then 'admin_approved' else 'admin_rejected' end,
    case when p_decision='approve'
      then 'An administrator authorized this exact proposal.'
      else 'An administrator rejected this proposal.'
    end,
    v_proposal.request_id,p_proposal_id,
    jsonb_build_object('authorization_id',v_auth_id,'proposal_hash',v_hash,'comment',p_comment)
  );
  return to_jsonb(v_proposal);
end;
$$;

create function public.homi_agent_submit_mock_order(
  p_household_id uuid,p_proposal_id uuid,p_idempotency_key uuid
)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_proposal public.homi_agent_proposals;
  v_auth public.homi_agent_authorizations;
  v_limits public.homi_agent_limits;
  v_line public.homi_agent_proposal_lines;
  v_hash text;
  v_name text;
  v_order public.homi_agent_orders;
  v_existing public.homi_agent_orders;
  v_failure_reason text;
  v_failure_state text;
begin
  perform homi_private.require_member(p_household_id);
  select * into v_proposal from public.homi_agent_proposals
   where id=p_proposal_id and household_id=p_household_id for update;
  if not found then raise exception 'Not found' using errcode='P0002'; end if;
  if p_idempotency_key is null then
    perform homi_private.homi_agent_audit(
      p_household_id,'submission_refused','Submission was refused because a request key was missing.',
      v_proposal.request_id,p_proposal_id
    );
    return jsonb_build_object('refused',true,'reason','A retry-safe request key is required.');
  end if;
  select * into v_existing from public.homi_agent_orders where proposal_id=p_proposal_id;
  if found then
    return jsonb_build_object('refused',false,'duplicate',true,'order',to_jsonb(v_existing));
  end if;
  if not homi_private.is_admin(p_household_id) then
    perform homi_private.homi_agent_audit(
      p_household_id,'submission_refused','Only an administrator may submit a simulated order.',
      v_proposal.request_id,p_proposal_id
    );
    return jsonb_build_object('refused',true,'reason','Only a household administrator may submit a simulated order.');
  end if;
  select * into v_auth from public.homi_agent_authorizations
   where proposal_id=p_proposal_id and decision='approved'
     and invalidated_at is null order by decided_at desc limit 1 for update;
  if not found then
    perform homi_private.homi_agent_audit(
      p_household_id,'submission_refused','Submission was refused because no admin authorization exists.',
      v_proposal.request_id,p_proposal_id
    );
    return jsonb_build_object('refused',true,'reason','This proposal has not been approved by a household administrator.');
  end if;
  if v_auth.used_at is not null then
    perform homi_private.homi_agent_audit(
      p_household_id,'submission_refused','Submission was refused because authorization was already used.',
      v_proposal.request_id,p_proposal_id
    );
    return jsonb_build_object('refused',true,'reason','This authorization has already been used.');
  end if;
  if v_auth.expires_at<=clock_timestamp() then
     perform homi_private.homi_agent_invalidate_proposal(p_proposal_id);
    update public.homi_agent_proposals set status='expired' where id=p_proposal_id;
    perform homi_private.homi_agent_audit(
      p_household_id,'submission_refused','Submission was refused because authorization expired.',
      v_proposal.request_id,p_proposal_id
    );
    return jsonb_build_object('refused',true,'reason','This authorization expired. Ask an administrator to review a new proposal.');
  end if;
  if not exists (
    select 1 from public.household_members
     where household_id=p_household_id and user_id=v_auth.admin_user_id and role='admin'
  ) then
     perform homi_private.homi_agent_invalidate_proposal(p_proposal_id);
    update public.homi_agent_proposals set status='invalidated' where id=p_proposal_id;
    update public.homi_agent_authorizations set invalidated_at=clock_timestamp()
     where id=v_auth.id;
    perform homi_private.homi_agent_audit(
      p_household_id,'submission_refused','Submission was refused because the authorizing user is no longer an administrator.',
      v_proposal.request_id,p_proposal_id
    );
    return jsonb_build_object('refused',true,'reason','The authorizing user is no longer a household administrator.');
  end if;
  v_hash := homi_private.homi_agent_proposal_hash(p_proposal_id);
  if v_hash is distinct from v_auth.proposal_hash
    or v_hash is distinct from v_proposal.proposal_hash then
    perform homi_private.homi_agent_invalidate_proposal(p_proposal_id);
    perform homi_private.homi_agent_audit(
      p_household_id,'submission_refused','Submission was refused because proposal details changed.',
      v_proposal.request_id,p_proposal_id
    );
    return jsonb_build_object('refused',true,'reason','Proposal details changed after approval. It is pending a fresh admin review.');
  end if;
  if v_proposal.status<>'authorized' then
    perform homi_private.homi_agent_audit(
      p_household_id,'submission_refused','Submission was refused because the proposal is not authorized.',
      v_proposal.request_id,p_proposal_id
    );
    return jsonb_build_object('refused',true,'reason','This proposal is not authorized for submission.');
  end if;
  select * into v_limits from public.homi_agent_limits
   where household_id=p_household_id for update;
  if not found then
    perform homi_private.homi_agent_audit(
      p_household_id,'submission_refused','Submission was refused because spending limits are unavailable.',
      v_proposal.request_id,p_proposal_id
    );
    return jsonb_build_object('refused',true,'reason','Household spending limits are unavailable.');
  end if;
  if v_limits.month_start<>date_trunc('month',clock_timestamp() at time zone 'UTC')::date then
    update public.homi_agent_limits set
      month_start=date_trunc('month',clock_timestamp() at time zone 'UTC')::date,
      monthly_spent_cents=0,updated_at=clock_timestamp()
     where household_id=p_household_id returning * into v_limits;
  end if;
  if v_proposal.total_cents>v_limits.per_order_cents then
    perform homi_private.homi_agent_audit(
      p_household_id,'submission_refused','Submission was refused because the per-order limit changed.',
      v_proposal.request_id,p_proposal_id
    );
    return jsonb_build_object('refused',true,'reason','The order now exceeds the household per-order limit.');
  end if;
  if v_limits.monthly_spent_cents+v_proposal.total_cents>v_limits.monthly_limit_cents then
    perform homi_private.homi_agent_audit(
      p_household_id,'submission_refused','Submission was refused because the monthly limit would be exceeded.',
      v_proposal.request_id,p_proposal_id
    );
    return jsonb_build_object('refused',true,'reason','The order would exceed the household monthly spending limit.');
  end if;
  select display_name into v_name from public.profiles where id=auth.uid();

  begin
    -- The existing per-item receipt RPC remains the sole inventory updater.
    -- Transactional context prevents its direct use to bypass this bundle's auth.
    for v_line in
      select * from public.homi_agent_proposal_lines
       where proposal_id=p_proposal_id order by id
    loop
      insert into homi_private.homi_agent_action_context(
        transaction_id,action,purchase_proposal_id
      ) values (txid_current(),'submit',v_line.purchase_proposal_id);
      perform public.homi_record_simulated_purchase_and_update_inventory(
        p_household_id,v_line.purchase_proposal_id,v_line.record_idempotency_key
      );
      delete from homi_private.homi_agent_action_context
        where transaction_id=txid_current() and action='submit'
          and purchase_proposal_id=v_line.purchase_proposal_id;
    end loop;

    update public.homi_agent_limits set
      monthly_spent_cents=monthly_spent_cents+v_proposal.total_cents,
      updated_at=clock_timestamp()
     where household_id=p_household_id;
    insert into public.homi_agent_orders(
      household_id,proposal_id,request_id,receipt_code,total_cents,requester_name,
      authorized_by,authorized_by_name,estimated_delivery_at
    ) values (
      p_household_id,p_proposal_id,v_proposal.request_id,
      'AGT-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),
      v_proposal.total_cents,v_proposal.created_by_name,v_auth.admin_user_id,
      v_auth.admin_name,clock_timestamp()+interval '3 days'
    ) returning * into v_order;
    update public.homi_agent_authorizations set used_at=clock_timestamp()
     where id=v_auth.id;
    update public.homi_agent_proposals set status='submitted_simulated'
     where id=p_proposal_id;
  exception when others then
    get stacked diagnostics
      v_failure_reason=message_text,
      v_failure_state=returned_sqlstate;
    perform homi_private.homi_agent_audit(
      p_household_id,'submission_refused',
      'The simulated submission failed; its inventory and order changes were rolled back.',
      v_proposal.request_id,p_proposal_id,
      jsonb_build_object('sqlstate',v_failure_state,'reason',v_failure_reason)
    );
    return jsonb_build_object(
      'refused',true,
      'reason',coalesce(v_failure_reason,'The simulated submission failed; no order was recorded.')
    );
  end;

  perform homi_private.homi_agent_audit(
    p_household_id,'simulated_order_created',
    'An administrator-authorized simulated order was recorded; no retailer order or payment occurred.',
    v_proposal.request_id,p_proposal_id,
    jsonb_build_object('order_id',v_order.id,'total_cents',v_order.total_cents)
  );
  return jsonb_build_object('refused',false,'duplicate',false,'order',to_jsonb(v_order));
end;
$$;

revoke all on function public.homi_agent_record_request(uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.homi_agent_record_request(uuid,text,uuid) to authenticated;
revoke all on function public.homi_agent_set_request_items(uuid,uuid,jsonb,text,text) from public,anon,authenticated;
grant execute on function public.homi_agent_set_request_items(uuid,uuid,jsonb,text,text) to authenticated;
revoke all on function public.homi_agent_create_proposal(uuid,uuid,jsonb,text,text[]) from public,anon,authenticated;
grant execute on function public.homi_agent_create_proposal(uuid,uuid,jsonb,text,text[]) to authenticated;
revoke all on function public.homi_agent_decide_proposal(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.homi_agent_decide_proposal(uuid,uuid,text,text) to authenticated;
revoke all on function public.homi_agent_submit_mock_order(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.homi_agent_submit_mock_order(uuid,uuid,uuid) to authenticated;
revoke all on function homi_private.homi_agent_sha256(text),
  homi_private.homi_agent_proposal_snapshot(uuid),
  homi_private.homi_agent_proposal_hash(uuid),
  homi_private.homi_agent_audit(uuid,text,text,uuid,uuid,jsonb),
  homi_private.homi_agent_invalidate_proposal(uuid),
  homi_private.homi_agent_line_prepare_update(),
  homi_private.homi_agent_line_invalidation_trigger(),
  homi_private.homi_agent_purchase_row_guard()
  from public,anon,authenticated;

-- Extend the existing household-deletion allowlist before any new household
-- data exists. The same single-household lock, checks, and deletion semantics
-- remain; only these newly introduced related tables are recognized.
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
         'public.homi_agent_authorizations','public.homi_agent_orders','public.homi_agent_audit'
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
           'homi_agent_orders','homi_agent_audit'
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
      'public.homi_agent_authorizations','public.homi_agent_orders','public.homi_agent_audit'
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
  ) then
    raise exception 'Purchasing Agent records link across households. No data was deleted.' using errcode='55000';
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
    select 1 from public.mock_orders order_row
    left join public.purchase_proposals proposal on proposal.id=order_row.proposal_id
    where (order_row.household_id=p_household_id or proposal.household_id=p_household_id)
      and order_row.household_id is distinct from proposal.household_id
  ) then
    raise exception 'Purchase records are linked across households. No data was deleted.' using errcode='55000';
  end if;

  -- Explicitly delete only the selected home's child records; user profiles and
  -- the project-wide Gemini request counter are not touched.
  insert into homi_private.homi_agent_action_context(
    transaction_id,action,purchase_proposal_id
  )
  select txid_current(),'delete_household',line.purchase_proposal_id
    from public.homi_agent_proposal_lines line
   where line.household_id=p_household_id
  on conflict do nothing;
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
revoke all on function public.homi_delete_household(uuid) from public,anon,authenticated,service_role;
grant execute on function public.homi_delete_household(uuid) to authenticated;

notify pgrst,'reload schema';
commit;

-- Read-only verification queries; no rows or security settings are modified.
select
  (select count(*)=42 from public.homi_agent_sample_products) as sample_catalog_seeded,
  (select relrowsecurity from pg_class where oid='public.homi_agent_requests'::regclass) as requests_rls_enabled,
  (select relrowsecurity from pg_class where oid='public.homi_agent_proposals'::regclass) as proposals_rls_enabled,
  (select relrowsecurity from pg_class where oid='public.homi_agent_audit'::regclass) as audit_rls_enabled,
  has_function_privilege('authenticated','public.homi_agent_decide_proposal(uuid,uuid,text,text)','EXECUTE') as admin_decision_rpc_enabled,
  has_function_privilege('authenticated','public.homi_agent_submit_mock_order(uuid,uuid,uuid)','EXECUTE') as server_checked_submission_rpc_enabled,
  not has_table_privilege('authenticated','public.homi_agent_proposals','INSERT')
    and not has_table_privilege('authenticated','public.homi_agent_authorizations','INSERT')
    and not has_table_privilege('authenticated','public.homi_agent_orders','INSERT') as direct_agent_writes_blocked;
