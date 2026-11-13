-- Homi M1. REVIEW before running in the intended Supabase DEVELOPMENT project.
-- No DROP, no changes to auth.users, no external network calls, no paid APIs.
-- No IF NOT EXISTS for app objects: any collision aborts the entire transaction.
-- This migration is intentionally not run automatically on startup or publish.
begin;

create schema homi_private;
revoke all on schema homi_private from public, anon, authenticated;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (length(display_name) between 1 and 60),
  created_at timestamptz not null default now()
);
create table public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 2 and 60),
  owner_id uuid not null references public.profiles(id),
  currency text not null default 'CAD' check (currency = 'CAD'),
  split_policy text not null default 'equal' check (split_policy = 'equal'),
  approval_policy text not null default 'admin' check (approval_policy = 'admin'),
  live_purchasing_enabled boolean not null default false check (not live_purchasing_enabled),
  created_at timestamptz not null default now()
);
create table public.household_members (
  household_id uuid not null references public.households(id),
  user_id uuid not null references public.profiles(id),
  role text not null check (role in ('admin','member')),
  joined_at timestamptz not null default now(),
  primary key (household_id,user_id)
);
create index household_members_user on public.household_members(user_id);
create table public.household_invites (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id),
  token_hash text not null unique,
  created_by uuid not null references public.profiles(id),
  expires_at timestamptz not null default now() + interval '24 hours',
  used_at timestamptz,
  used_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  check ((used_at is null) = (used_by is null))
);
create index household_invites_household on public.household_invites(household_id);
create table public.inventory_items (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id),
  name text not null check (length(btrim(name)) between 1 and 80),
  category text not null check (category in ('Kitchen','Bathroom','Laundry','Cleaning','Other')),
  quantity numeric(12,3) not null check (quantity between 0 and 100000),
  unit text not null check (length(btrim(unit)) between 1 and 24),
  low_threshold numeric(12,3) not null check (low_threshold between 0 and 100000),
  running_low boolean not null default false,
  source text not null default 'manual' check (source = 'manual'),
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (household_id,id)
);
create index inventory_items_household on public.inventory_items(household_id);
create table public.inventory_events (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id),
  -- Historical snapshot, not a foreign key: deleting inventory must preserve the event.
  item_id uuid not null,
  item_name text not null,
  unit text not null,
  actor_id uuid not null references public.profiles(id),
  actor_name text not null,
  event_type text not null check (event_type in ('created','updated','consumed','deleted')),
  delta numeric(12,3) not null,
  idempotency_key uuid,
  result_snapshot jsonb,
  created_at timestamptz not null default now(),
  unique (actor_id,idempotency_key)
);
create index inventory_events_recent on public.inventory_events(household_id,created_at desc);

-- Definer helpers avoid recursive household_members policies. Not directly executable by clients.
create function homi_private.is_member(p_household_id uuid)
returns boolean language sql stable security definer set search_path = pg_catalog as $$
  select exists(select 1 from public.household_members where household_id=p_household_id and user_id=auth.uid());
$$;
create function homi_private.is_admin(p_household_id uuid)
returns boolean language sql stable security definer set search_path = pg_catalog as $$
  select exists(select 1 from public.household_members where household_id=p_household_id and user_id=auth.uid() and role='admin');
$$;
create function homi_private.shares_home(p_user_id uuid)
returns boolean language sql stable security definer set search_path = pg_catalog as $$
  select p_user_id=auth.uid() or exists (
    select 1 from public.household_members a join public.household_members b on a.household_id=b.household_id
    where a.user_id=auth.uid() and b.user_id=p_user_id
  );
$$;
create function homi_private.require_member(p_household_id uuid, p_admin boolean default false)
returns void language plpgsql security definer set search_path = pg_catalog as $$
begin
  if auth.uid() is null or not homi_private.is_member(p_household_id)
    or (p_admin and not homi_private.is_admin(p_household_id)) then
    raise exception 'Household access denied' using errcode='42501';
  end if;
end;
$$;
create function homi_private.ensure_profile()
returns void language plpgsql security definer set search_path = pg_catalog as $$
declare v_name text;
begin
  if auth.uid() is null then raise exception 'Sign in required' using errcode='42501'; end if;
  select left(coalesce(nullif(btrim(raw_user_meta_data->>'display_name'),''),'Roommate'),60)
    into v_name from auth.users where id=auth.uid();
  insert into public.profiles(id,display_name) values(auth.uid(),v_name) on conflict(id) do nothing;
end;
$$;
create function homi_private.validate_item(p_name text,p_category text,p_quantity numeric,p_unit text,p_threshold numeric)
returns void language plpgsql set search_path = pg_catalog as $$
begin
  if p_name is null or length(btrim(p_name)) not between 1 and 80 or p_unit is null
    or length(btrim(p_unit)) not between 1 and 24 or p_category is null
    or p_category not in ('Kitchen','Bathroom','Laundry','Cleaning','Other') then
    raise exception 'Invalid item details' using errcode='22023';
  end if;
  if p_quantity is null or p_threshold is null or p_quantity not between 0 and 100000
    or p_threshold not between 0 and 100000 then
    raise exception 'Quantity cannot be negative or exceed 100000.' using errcode='22023';
  end if;
  if round(p_quantity,3) <> p_quantity or round(p_threshold,3) <> p_threshold then
    raise exception 'Use no more than three decimal places.' using errcode='22023';
  end if;
end;
$$;
create function homi_private.log_event(p_item public.inventory_items,p_type text,p_delta numeric,
  p_key uuid default null,p_snapshot jsonb default null)
returns void language sql security definer set search_path = pg_catalog as $$
  insert into public.inventory_events(household_id,item_id,item_name,unit,actor_id,actor_name,event_type,delta,idempotency_key,result_snapshot)
    select (p_item).household_id,(p_item).id,(p_item).name,(p_item).unit,auth.uid(),display_name,p_type,p_delta,p_key,p_snapshot
    from public.profiles where id=auth.uid();
$$;

alter table public.profiles enable row level security;
alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.household_invites enable row level security;
alter table public.inventory_items enable row level security;
alter table public.inventory_events enable row level security;

-- No write policies: all writes go through the explicitly checked RPCs below.
create policy profiles_household_read on public.profiles for select to authenticated using(homi_private.shares_home(id));
create policy households_member_read on public.households for select to authenticated using(homi_private.is_member(id));
create policy members_household_read on public.household_members for select to authenticated using(homi_private.is_member(household_id));
create policy items_household_read on public.inventory_items for select to authenticated using(homi_private.is_member(household_id));
create policy events_household_read on public.inventory_events for select to authenticated using(homi_private.is_member(household_id));
-- Invitations have NO select policy, including for admins. Token hashes never leave the DB.

create function public.homi_create_household(p_name text)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare v_home public.households;
begin
  perform homi_private.ensure_profile();
  if p_name is null or length(btrim(p_name)) not between 2 and 60 then
    raise exception 'Household name must contain 2 to 60 characters.' using errcode='22023';
  end if;
  -- Prevent unbounded creation even when calling Data API directly.
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,0));
  if (select count(*) from public.households where owner_id=auth.uid()) >= 5 then
    raise exception 'Household creation limit reached' using errcode='22023';
  end if;
  insert into public.households(name,owner_id) values(btrim(p_name),auth.uid()) returning * into v_home;
  insert into public.household_members(household_id,user_id,role) values(v_home.id,auth.uid(),'admin');
  return to_jsonb(v_home);
end;
$$;

create function public.homi_create_invite(p_household_id uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare v_token text; v_expiry timestamptz := now()+interval '24 hours'; v_uuid uuid;
begin
  perform homi_private.require_member(p_household_id,true);
  perform 1 from public.households where id=p_household_id for update;
  if (select count(*) from public.household_members where household_id=p_household_id) >= 5 then
    raise exception 'This household already has five members.' using errcode='22023';
  end if;
  if (select count(*) from public.household_invites where household_id=p_household_id and used_at is null and expires_at>now()) >= 10 then
    raise exception 'This household has too many active invitations. Wait for one to expire.' using errcode='22023';
  end if;
  -- Two random UUIDs provide a high-entropy 64-character token. Store only its SHA-256 hash.
  v_token := replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-','');
  insert into public.household_invites(household_id,token_hash,created_by,expires_at)
    values(p_household_id,encode(sha256(convert_to(v_token,'UTF8')),'hex'),auth.uid(),v_expiry) returning id into v_uuid;
  return jsonb_build_object('token',v_token,'expires_at',v_expiry);
end;
$$;

create function public.homi_join_household(p_token text)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare v_id uuid; v_invite public.household_invites; v_home public.households;
begin
  perform homi_private.ensure_profile();
  if p_token is null or p_token !~ '^[a-f0-9]{64}$' then
    raise exception 'This invitation is invalid, expired, or already used.' using errcode='22023';
  end if;
  select household_id into v_id from public.household_invites
    where token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex');
  if v_id is null then raise exception 'This invitation is invalid, expired, or already used.' using errcode='22023'; end if;
  -- Always lock household before invite: serializes capacity across different invitations.
  select * into v_home from public.households where id=v_id for update;
  select * into v_invite from public.household_invites
    where token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex') for update;
  if v_invite.used_at is not null or v_invite.expires_at<=clock_timestamp() then
    raise exception 'This invitation is invalid, expired, or already used.' using errcode='22023';
  end if;
  if exists(select 1 from public.household_members where household_id=v_id and user_id=auth.uid()) then
    raise exception 'You already belong to this household.' using errcode='22023';
  end if;
  if (select count(*) from public.household_members where household_id=v_id)>=5 then
    raise exception 'This household already has five members.' using errcode='22023';
  end if;
  insert into public.household_members(household_id,user_id,role) values(v_id,auth.uid(),'member');
  update public.household_invites set used_at=now(),used_by=auth.uid() where id=v_invite.id;
  return to_jsonb(v_home);
end;
$$;

create function public.homi_create_item(p_household_id uuid,p_name text,p_category text,p_quantity numeric,
  p_unit text,p_low_threshold numeric,p_running_low boolean default false)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare v_item public.inventory_items;
begin
  perform homi_private.require_member(p_household_id);
  perform homi_private.validate_item(p_name,p_category,p_quantity,p_unit,p_low_threshold);
  perform 1 from public.households where id=p_household_id for update;
  if (select count(*) from public.inventory_items where household_id=p_household_id)>=200 then
    raise exception 'A household can contain at most 200 inventory items.' using errcode='22023';
  end if;
  insert into public.inventory_items(household_id,name,category,quantity,unit,low_threshold,running_low)
    values(p_household_id,btrim(p_name),p_category,p_quantity,btrim(p_unit),p_low_threshold,coalesce(p_running_low,false))
    returning * into v_item;
  perform homi_private.log_event(v_item,'created',v_item.quantity);
  return to_jsonb(v_item);
end;
$$;
create function public.homi_update_item(p_household_id uuid,p_item_id uuid,p_name text,p_category text,
  p_quantity numeric,p_unit text,p_low_threshold numeric,p_running_low boolean,p_version integer)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare v_old public.inventory_items; v_item public.inventory_items;
begin
  perform homi_private.require_member(p_household_id);
  perform homi_private.validate_item(p_name,p_category,p_quantity,p_unit,p_low_threshold);
  select * into v_old from public.inventory_items where id=p_item_id and household_id=p_household_id for update;
  if not found then raise exception 'Not found' using errcode='P0002'; end if;
  if p_version is null or v_old.version<>p_version then raise exception 'Concurrent edit' using errcode='40001'; end if;
  update public.inventory_items set name=btrim(p_name),category=p_category,quantity=p_quantity,unit=btrim(p_unit),
    low_threshold=p_low_threshold,running_low=coalesce(p_running_low,false),version=version+1,updated_at=now()
    where id=p_item_id and household_id=p_household_id returning * into v_item;
  perform homi_private.log_event(v_item,'updated',v_item.quantity-v_old.quantity);
  return to_jsonb(v_item);
end;
$$;
create function public.homi_delete_item(p_household_id uuid,p_item_id uuid)
returns void language plpgsql security definer set search_path = pg_catalog as $$
declare v_item public.inventory_items;
begin
  perform homi_private.require_member(p_household_id);
  select * into v_item from public.inventory_items where id=p_item_id and household_id=p_household_id for update;
  if not found then raise exception 'Not found' using errcode='P0002'; end if;
  perform homi_private.log_event(v_item,'deleted',-v_item.quantity);
  delete from public.inventory_items where id=p_item_id and household_id=p_household_id;
end;
$$;
create function public.homi_consume_item(p_household_id uuid,p_item_id uuid,p_amount numeric,p_idempotency_key uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare v_item public.inventory_items; v_event public.inventory_events; v_result jsonb;
begin
  perform homi_private.require_member(p_household_id);
  if p_amount is null or p_amount<=0 or p_amount>100000 or p_idempotency_key is null then
    raise exception 'Invalid consumption' using errcode='22023';
  end if;
  if round(p_amount,3)<>p_amount then raise exception 'Use no more than three decimal places.' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_idempotency_key::text,0));
  select * into v_event from public.inventory_events where actor_id=auth.uid() and idempotency_key=p_idempotency_key;
  if found then
    if v_event.household_id<>p_household_id or v_event.item_id<>p_item_id or v_event.delta<>-p_amount or v_event.event_type<>'consumed' then
      raise exception 'This request key was already used for a different action.' using errcode='22023';
    end if;
    return v_event.result_snapshot;
  end if;
  select * into v_item from public.inventory_items where id=p_item_id and household_id=p_household_id for update;
  if not found then raise exception 'Not found' using errcode='P0002'; end if;
  if v_item.quantity<p_amount then raise exception 'Not enough stock to record this consumption.' using errcode='22023'; end if;
  update public.inventory_items set quantity=quantity-p_amount,version=version+1,updated_at=now()
    where id=p_item_id and household_id=p_household_id returning * into v_item;
  v_result := to_jsonb(v_item);
  perform homi_private.log_event(v_item,'consumed',-p_amount,p_idempotency_key,v_result);
  return v_result;
end;
$$;

-- Least privilege: explicit tables, never broad grants on existing Supabase objects.
revoke all on public.profiles,public.households,public.household_members,public.household_invites,
  public.inventory_items,public.inventory_events from public,anon,authenticated;
grant select on public.profiles,public.households,public.household_members,public.inventory_items,public.inventory_events to authenticated;

revoke all on all functions in schema homi_private from public,anon,authenticated;
-- Helpers used by RLS need execute permission, but schema is NOT exposed through PostgREST.
grant usage on schema homi_private to authenticated;
grant execute on function homi_private.is_member(uuid),homi_private.shares_home(uuid) to authenticated;

revoke all on function public.homi_create_household(text),public.homi_create_invite(uuid),public.homi_join_household(text),
  public.homi_create_item(uuid,text,text,numeric,text,numeric,boolean),
  public.homi_update_item(uuid,uuid,text,text,numeric,text,numeric,boolean,integer),
  public.homi_delete_item(uuid,uuid),public.homi_consume_item(uuid,uuid,numeric,uuid) from public,anon,authenticated;
grant execute on function public.homi_create_household(text),public.homi_create_invite(uuid),public.homi_join_household(text),
  public.homi_create_item(uuid,text,text,numeric,text,numeric,boolean),
  public.homi_update_item(uuid,uuid,text,text,numeric,text,numeric,boolean,integer),
  public.homi_delete_item(uuid,uuid),public.homi_consume_item(uuid,uuid,numeric,uuid) to authenticated;

notify pgrst,'reload schema';
commit;
