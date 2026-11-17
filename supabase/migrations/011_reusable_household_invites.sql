-- DEVELOPMENT MIGRATION: make household invitations reusable until expiry or
-- administrator revocation. This file is prepared for review; do not run it
-- against the shared Supabase database without the owner's explicit approval.
--
-- Installation adds one nullable metadata column and replaces three RPCs.
-- It does not delete or rewrite household, member, invitation, or other data.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

do $preflight$
begin
  if pg_catalog.to_regclass('public.households') is null
     or pg_catalog.to_regclass('public.household_members') is null
     or pg_catalog.to_regclass('public.household_invites') is null then
    raise exception 'Reusable invite migration stopped: the M1 household tables are missing.'
      using errcode = '55000';
  end if;

  if pg_catalog.to_regprocedure('homi_private.ensure_profile()') is null
     or pg_catalog.to_regprocedure('homi_private.require_member(uuid,boolean)') is null then
    raise exception 'Reusable invite migration stopped: required Homi authorization helpers are missing.'
      using errcode = '55000';
  end if;

  if not exists (
    select 1 from pg_catalog.pg_class
     where oid = pg_catalog.to_regclass('public.household_invites')
       and relrowsecurity
  ) then
    raise exception 'Reusable invite migration stopped: household_invites row-level security is not enabled.'
      using errcode = '55000';
  end if;

  if not exists (
    select 1 from pg_catalog.pg_attribute
     where attrelid = pg_catalog.to_regclass('public.household_invites')
       and attname = 'used_at' and not attisdropped
  ) or not exists (
    select 1 from pg_catalog.pg_attribute
     where attrelid = pg_catalog.to_regclass('public.household_invites')
       and attname = 'used_by' and not attisdropped
  ) or not exists (
    select 1 from pg_catalog.pg_attribute
     where attrelid = pg_catalog.to_regclass('public.household_invites')
       and attname = 'expires_at' and not attisdropped
  ) then
    raise exception 'Reusable invite migration stopped: the invitation table differs from the reviewed M1 schema.'
      using errcode = '55000';
  end if;
end;
$preflight$;

alter table public.household_invites
  add column if not exists revoked_at timestamptz;

create or replace function public.homi_create_invite(p_household_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_token text;
  v_expiry timestamptz := clock_timestamp() + interval '24 hours';
begin
  perform homi_private.require_member(p_household_id, true);
  perform 1 from public.households where id = p_household_id for update;
  if not found then
    raise exception 'Not found' using errcode = 'P0002';
  end if;

  if (select count(*) from public.household_members where household_id = p_household_id) >= 5 then
    raise exception 'This household has reached its maximum of 5 members.' using errcode = '22023';
  end if;

  if (
    select count(*)
      from public.household_invites
     where household_id = p_household_id
       and used_at is null
       and revoked_at is null
       and expires_at > clock_timestamp()
  ) >= 10 then
    raise exception 'This household has too many active invitations. Wait for one to expire.'
      using errcode = '22023';
  end if;

  -- The raw token is returned once; only its SHA-256 hash is stored.
  v_token := replace(pg_catalog.gen_random_uuid()::text, '-', '')
          || replace(pg_catalog.gen_random_uuid()::text, '-', '');
  insert into public.household_invites(household_id, token_hash, created_by, expires_at)
    values (
      p_household_id,
      pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_token, 'UTF8')), 'hex'),
      auth.uid(),
      v_expiry
    );
  return pg_catalog.jsonb_build_object('token', v_token, 'expires_at', v_expiry);
end;
$function$;

create or replace function public.homi_join_household(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_household_id uuid;
  v_invite public.household_invites;
  v_household public.households;
  v_token_hash text;
begin
  perform homi_private.ensure_profile();

  if p_token is null or p_token !~ '^[a-f0-9]{64}$' then
    raise exception 'This invitation is invalid, expired, or already used.' using errcode = '22023';
  end if;

  v_token_hash := pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to(p_token, 'UTF8')),
    'hex'
  );

  select household_id
    into v_household_id
    from public.household_invites
   where token_hash = v_token_hash;
  if v_household_id is null then
    raise exception 'This invitation is invalid, expired, or already used.' using errcode = '22023';
  end if;

  -- Serialize joins on the household row so concurrent requests cannot exceed
  -- five members, even when they use different invitation tokens.
  select *
    into v_household
    from public.households
   where id = v_household_id
   for update;
  if not found then
    raise exception 'This invitation is invalid, expired, or already used.' using errcode = '22023';
  end if;

  -- Keep a consistent lock order: household first, then invitation.
  select *
    into v_invite
    from public.household_invites
   where token_hash = v_token_hash
   for update;
  if not found
     or v_invite.used_at is not null
     or v_invite.revoked_at is not null
     or v_invite.expires_at <= clock_timestamp() then
    raise exception 'This invitation is invalid, expired, or already used.' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.household_members
     where household_id = v_household_id
       and user_id = auth.uid()
  ) then
    raise exception 'You already belong to this household.' using errcode = '22023';
  end if;

  if (
    select count(*)
      from public.household_members
     where household_id = v_household_id
  ) >= 5 then
    raise exception 'This household has reached its maximum of 5 members.' using errcode = '22023';
  end if;

  insert into public.household_members(household_id, user_id, role)
    values (v_household_id, auth.uid(), 'member');

  -- Do not mark a successful redemption as used: other distinct users may join
  -- through the same invitation until it expires or an admin revokes it.
  return pg_catalog.to_jsonb(v_household);
end;
$function$;

create or replace function public.homi_revoke_invites(p_household_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $function$
begin
  perform homi_private.require_member(p_household_id, true);
  perform 1 from public.households where id = p_household_id for update;
  if not found then
    raise exception 'Not found' using errcode = 'P0002';
  end if;

  update public.household_invites
     set revoked_at = clock_timestamp()
   where household_id = p_household_id
     and used_at is null
     and revoked_at is null
     and expires_at > clock_timestamp();
end;
$function$;

revoke all on function public.homi_create_invite(uuid) from public, anon, authenticated, service_role;
revoke all on function public.homi_join_household(text) from public, anon, authenticated, service_role;
revoke all on function public.homi_revoke_invites(uuid) from public, anon, authenticated, service_role;
grant execute on function public.homi_create_invite(uuid) to authenticated;
grant execute on function public.homi_join_household(text) to authenticated;
grant execute on function public.homi_revoke_invites(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
