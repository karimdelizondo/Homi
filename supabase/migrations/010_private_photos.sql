-- Homi household and profile photos.
-- REVIEW and apply manually in the intended Supabase DEVELOPMENT project.
-- This migration creates one private bucket and scoped policies. It does not
-- upload, copy, or delete any existing user data.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

do $preflight$
begin
  if to_regprocedure('homi_private.is_admin(uuid)') is null
     or not exists (
       select 1
         from pg_catalog.pg_proc as proc
        where proc.oid = to_regprocedure('homi_private.is_admin(uuid)')
          and proc.prosecdef
     ) then
    raise exception 'Photo migration stopped: the SECURITY DEFINER household-admin helper is missing. Review the base schema first.'
      using errcode = '55000';
  end if;

  if exists (
    select 1 from storage.buckets where id = 'homi-private-photos'
  ) then
    raise exception 'Photo migration stopped: bucket homi-private-photos already exists. Review it before continuing.'
      using errcode = '55000';
  end if;

  if exists (
    select 1
      from pg_catalog.pg_policies
     where schemaname = 'storage'
       and tablename = 'objects'
  ) then
    raise exception 'Photo migration stopped: storage.objects already has policies. Review and merge them before continuing.'
      using errcode = '55000';
  end if;

  if not exists (
    select 1
      from pg_catalog.pg_class as relation
     where relation.oid = 'storage.objects'::regclass
       and relation.relrowsecurity
  ) then
    raise exception 'Photo migration stopped: row-level security is not enabled on storage.objects.'
      using errcode = '55000';
  end if;

  if exists (
    select 1
      from pg_catalog.pg_class as relation
     where relation.oid in ('public.profiles'::regclass, 'public.households'::regclass)
       and not relation.relrowsecurity
  ) then
    raise exception 'Photo migration stopped: row-level security is not enabled on profiles and households.'
      using errcode = '55000';
  end if;

  if exists (
    select 1
      from pg_catalog.pg_policies
     where schemaname = 'public'
       and tablename in ('profiles', 'households')
       and cmd in ('UPDATE', 'ALL')
  ) then
    raise exception 'Photo migration stopped: an UPDATE-capable policy exists on profiles or households. Review it before continuing.'
      using errcode = '55000';
  end if;

  -- The photo path is added below. Reject table-level UPDATE grants now:
  -- they would apply to the new column too. Homi writes these records through
  -- checked RPCs; no direct-table write path is part of the current design.
  if has_table_privilege('anon', 'public.profiles', 'UPDATE')
     or has_table_privilege('authenticated', 'public.profiles', 'UPDATE')
     or has_table_privilege('anon', 'public.households', 'UPDATE')
     or has_table_privilege('authenticated', 'public.households', 'UPDATE') then
    raise exception 'Photo migration stopped: direct UPDATE privileges exist on profiles or households. Review them before continuing.'
      using errcode = '55000';
  end if;

  if exists (
    select 1
      from pg_catalog.pg_attribute
     where attrelid = 'public.profiles'::regclass
       and attname = 'photo_path'
       and attnum > 0
       and not attisdropped
  ) or exists (
    select 1
      from pg_catalog.pg_attribute
     where attrelid = 'public.households'::regclass
       and attname = 'photo_path'
       and attnum > 0
       and not attisdropped
  ) then
    raise exception 'Photo migration stopped: a photo_path column already exists. Review the schema before continuing.'
      using errcode = '55000';
  end if;
end;
$preflight$;

alter table public.profiles
  add column photo_path text,
  add constraint profiles_photo_path_format check (
    photo_path is null
    or photo_path ~ (
      '^profiles/' || id::text ||
      '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|jpeg|png|webp)$'
    )
  );

alter table public.households
  add column photo_path text,
  add constraint households_photo_path_format check (
    photo_path is null
    or photo_path ~ (
      '^households/' || id::text ||
      '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|jpeg|png|webp)$'
    )
  );

-- Photos stay private. Storage enforces a 5 MiB cap and these image formats.
insert into storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
) values (
  'homi-private-photos',
  'homi-private-photos',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']::text[]
);

-- The existing helper checks the signed-in user's admin membership for the
-- supplied household. RLS policies need EXECUTE permission to call it.
revoke all on function homi_private.is_admin(uuid)
  from public, anon;
grant execute on function homi_private.is_admin(uuid) to authenticated;

-- The household deletion RPC removes its database rows atomically. This
-- private queue preserves Storage object paths across that deletion so the
-- authenticated API can remove the objects afterward. Failed cleanup remains
-- queued for retry; Storage objects are never deleted by editing its tables.
create table homi_private.photo_cleanup_queue (
  cleanup_id uuid primary key default gen_random_uuid(),
  object_path text not null unique,
  requested_by uuid not null,
  queued_at timestamptz not null default now(),
  constraint photo_cleanup_queue_path_format check (
    object_path ~ '^profiles/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|jpeg|png|webp)$'
    or object_path ~ '^households/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|jpeg|png|webp)$'
  )
);
revoke all on table homi_private.photo_cleanup_queue
  from public, anon, authenticated, service_role;

-- Called by Storage RLS after the household row is deleted. Only the user who
-- initiated the authorized household deletion can access a queued photo.
create function homi_private.can_delete_queued_photo(p_path text)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog
as $function$
  select auth.uid() is not null and exists (
    select 1
      from homi_private.photo_cleanup_queue as queue
     where queue.object_path = p_path
       and queue.requested_by = auth.uid()
  );
$function$;
revoke all on function homi_private.can_delete_queued_photo(text)
  from public, anon, authenticated, service_role;
grant execute on function homi_private.can_delete_queued_photo(text)
  to authenticated;

-- Queue every valid object under the household's own photo folder immediately
-- before its row is deleted. The deletion transaction rolls this back if the
-- household deletion itself fails.
create function homi_private.queue_household_photo_cleanup()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $function$
begin
  if auth.uid() is not null then
    insert into homi_private.photo_cleanup_queue (
      object_path,
      requested_by,
      queued_at
    )
    select object_row.name, auth.uid(), clock_timestamp()
      from storage.objects as object_row
     where object_row.bucket_id = 'homi-private-photos'
       and object_row.name ~ (
         '^households/' || old.id::text ||
         '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|jpeg|png|webp)$'
       )
    on conflict (object_path) do update
      set requested_by = excluded.requested_by,
          queued_at = excluded.queued_at;
  end if;
  return old;
end;
$function$;
revoke all on function homi_private.queue_household_photo_cleanup()
  from public, anon, authenticated, service_role;

create trigger homi_queue_household_photo_cleanup
  before delete on public.households
  for each row
  execute function homi_private.queue_household_photo_cleanup();

-- Replacements and removals queue the old object in the same transaction as
-- the photo-path update. The Storage API can then delete it safely; if that
-- fails, the caller can retry without losing the cleanup record.
create function homi_private.queue_replaced_photo_cleanup()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $function$
begin
  if old.photo_path is distinct from new.photo_path
     and old.photo_path is not null
     and auth.uid() is not null then
    insert into homi_private.photo_cleanup_queue (
      object_path,
      requested_by,
      queued_at
    ) values (
      old.photo_path,
      auth.uid(),
      clock_timestamp()
    )
    on conflict (object_path) do update
      set requested_by = excluded.requested_by,
          queued_at = excluded.queued_at;
  end if;
  return new;
end;
$function$;
revoke all on function homi_private.queue_replaced_photo_cleanup()
  from public, anon, authenticated, service_role;

create trigger homi_queue_replaced_profile_photo
  before update of photo_path on public.profiles
  for each row
  when (old.photo_path is distinct from new.photo_path)
  execute function homi_private.queue_replaced_photo_cleanup();

create trigger homi_queue_replaced_household_photo
  before update of photo_path on public.households
  for each row
  when (old.photo_path is distinct from new.photo_path)
  execute function homi_private.queue_replaced_photo_cleanup();

-- The signed-in app retrieves only its own cleanup queue after household
-- deletion, removes each object through Supabase Storage, then acknowledges
-- successful cleanup through the second RPC.
create function public.homi_list_photo_cleanup()
returns table(cleanup_id uuid, object_path text)
language plpgsql
security definer
set search_path = pg_catalog
as $function$
begin
  if auth.uid() is null then
    raise exception 'Sign in required.' using errcode = '42501';
  end if;

  return query
    select queue.cleanup_id, queue.object_path
      from homi_private.photo_cleanup_queue as queue
     where queue.requested_by = auth.uid()
     order by queue.queued_at, queue.cleanup_id
     limit 100;
end;
$function$;

create function public.homi_finish_photo_cleanup(p_cleanup_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_object_path text;
begin
  if auth.uid() is null then
    raise exception 'Sign in required.' using errcode = '42501';
  end if;

  select queue.object_path
    into v_object_path
    from homi_private.photo_cleanup_queue as queue
   where queue.cleanup_id = p_cleanup_id
     and queue.requested_by = auth.uid()
   for update;

  if not found then
    raise exception 'Photo cleanup request not found.' using errcode = 'P0002';
  end if;

  if exists (
    select 1
      from storage.objects as object_row
     where object_row.bucket_id = 'homi-private-photos'
       and object_row.name = v_object_path
  ) then
    raise exception 'Photo still exists in private storage.' using errcode = '55000';
  end if;

  delete from homi_private.photo_cleanup_queue as queue
   where queue.cleanup_id = p_cleanup_id
     and queue.requested_by = auth.uid();
end;
$function$;

revoke all on function public.homi_list_photo_cleanup()
  from public, anon, authenticated, service_role;
revoke all on function public.homi_finish_photo_cleanup(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.homi_list_photo_cleanup() to authenticated;
grant execute on function public.homi_finish_photo_cleanup(uuid) to authenticated;

-- Storage RLS evaluates these helpers as the signed-in user. Grant only the
-- schema visibility and helper execution required by the three policies below.
grant usage on schema homi_private to authenticated;
grant execute on function homi_private.is_member(uuid) to authenticated;
grant execute on function homi_private.shares_home(uuid) to authenticated;
grant execute on function homi_private.is_admin(uuid) to authenticated;
grant execute on function homi_private.can_delete_queued_photo(text) to authenticated;

-- Profile images can be read by the owner and their current household-mates.
-- Household images can only be read by members of that household.
create policy homi_private_photos_read
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'homi-private-photos'
    and (
      case
        when name ~ '^profiles/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|jpeg|png|webp)$'
          then split_part(name, '/', 2)::uuid = auth.uid()
            or homi_private.shares_home(split_part(name, '/', 2)::uuid)
        when name ~ '^households/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|jpeg|png|webp)$'
          then homi_private.is_member(split_part(name, '/', 2)::uuid)
        else false
      end
      or homi_private.can_delete_queued_photo(name)
    )
  );

-- Users may upload only into their own profile folder. Only household admins
-- may upload into a household folder. Unique names avoid in-place overwrites.
create policy homi_private_photos_insert
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'homi-private-photos'
    and case
      when name ~ '^profiles/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|jpeg|png|webp)$'
        then split_part(name, '/', 2) = auth.uid()::text
      when name ~ '^households/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|jpeg|png|webp)$'
        then homi_private.is_admin(split_part(name, '/', 2)::uuid)
      else false
    end
  );

-- A user can remove only their own profile images. Only a household admin can
-- remove its shared photo; queued cleanup is limited to the caller who initiated
-- the authorized replacement or household deletion. No UPDATE policy is needed.
create policy homi_private_photos_delete
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'homi-private-photos'
    and (
      case
        when name ~ '^profiles/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|jpeg|png|webp)$'
          then split_part(name, '/', 2) = auth.uid()::text
        when name ~ '^households/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|jpeg|png|webp)$'
          then homi_private.is_admin(split_part(name, '/', 2)::uuid)
        else false
      end
      or homi_private.can_delete_queued_photo(name)
    )
  );

-- The caller may change only their own profile photo. The function returns the
-- previous path so the client can safely remove the old object after the new
-- reference has been saved.
create function public.homi_set_profile_photo(p_photo_path text)
returns text
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_old_path text;
begin
  if auth.uid() is null then
    raise exception 'Sign in required.' using errcode = '42501';
  end if;

  perform homi_private.ensure_profile();

  if p_photo_path is not null
     and p_photo_path !~ (
       '^profiles/' || auth.uid()::text ||
       '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|jpeg|png|webp)$'
     ) then
    raise exception 'Invalid profile photo path.' using errcode = '22023';
  end if;

  if p_photo_path is not null and not exists (
    select 1
      from storage.objects
     where bucket_id = 'homi-private-photos'
       and name = p_photo_path
  ) then
    raise exception 'Uploaded profile photo was not found.' using errcode = '22023';
  end if;

  select photo_path
    into v_old_path
    from public.profiles
   where id = auth.uid()
   for update;

  update public.profiles
     set photo_path = p_photo_path
   where id = auth.uid();

  return v_old_path;
end;
$function$;

-- Only a current household admin may manage that household's shared photo.
create function public.homi_set_household_photo(p_household_id uuid, p_photo_path text)
returns text
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_old_path text;
begin
  perform homi_private.require_member(p_household_id, true);

  if p_photo_path is not null
     and p_photo_path !~ (
       '^households/' || p_household_id::text ||
       '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|jpeg|png|webp)$'
     ) then
    raise exception 'Invalid household photo path.' using errcode = '22023';
  end if;

  if p_photo_path is not null and not exists (
    select 1
      from storage.objects
     where bucket_id = 'homi-private-photos'
       and name = p_photo_path
  ) then
    raise exception 'Uploaded household photo was not found.' using errcode = '22023';
  end if;

  select photo_path
    into v_old_path
    from public.households
   where id = p_household_id
   for update;

  if not found then
    raise exception 'Household not found.' using errcode = 'P0002';
  end if;

  update public.households
     set photo_path = p_photo_path
   where id = p_household_id;

  return v_old_path;
end;
$function$;

revoke all on function public.homi_set_profile_photo(text)
  from public, anon, authenticated, service_role;
revoke all on function public.homi_set_household_photo(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.homi_set_profile_photo(text) to authenticated;
grant execute on function public.homi_set_household_photo(uuid, text) to authenticated;

comment on function public.homi_set_profile_photo(text) is
  'Sets only the signed-in user profile photo path and returns its previous path for private object cleanup.';
comment on function public.homi_set_household_photo(uuid, text) is
  'Sets a shared photo only for a household where the signed-in user is an admin and returns the previous path for cleanup.';
comment on function public.homi_list_photo_cleanup() is
  'Lists only the signed-in user’s queued household-photo objects for retryable private Storage cleanup.';
comment on function public.homi_finish_photo_cleanup(uuid) is
  'Acknowledges one caller-owned photo cleanup only after its Storage object is gone.';

notify pgrst, 'reload schema';
commit;
