-- Additive single-member removal. Apply only after reviewing in the intended
-- Supabase project; this migration is not run automatically by Homi.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '15s';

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
