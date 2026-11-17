-- Homi household and profile photos.
-- REVIEW and apply manually in the intended Supabase DEVELOPMENT project.
-- This migration creates one private bucket and scoped policies. It does not
-- upload, copy, or delete any existing user data.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

do $preflight$
begin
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
       and policyname in (
         'homi_private_photos_read',
         'homi_private_photos_insert',
         'homi_private_photos_delete'
       )
  ) then
    raise exception 'Photo migration stopped: one or more photo storage policies already exist. Review them before continuing.'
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

-- Profile images can be read by the owner and their current household-mates.
-- Household images can only be read by members of that household.
create policy homi_private_photos_read
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'homi-private-photos'
    and case
      when name ~ '^profiles/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|jpeg|png|webp)$'
        then homi_private.shares_home(split_part(name, '/', 2)::uuid)
      when name ~ '^households/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|jpeg|png|webp)$'
        then homi_private.is_member(split_part(name, '/', 2)::uuid)
      else false
    end
  );

-- Members may upload only into their own profile folder or a household folder
-- for a household they belong to. Unique names avoid in-place overwrites.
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
        then homi_private.is_member(split_part(name, '/', 2)::uuid)
      else false
    end
  );

-- A user can remove only their own profile images; a household member can
-- remove household images for their household. No UPDATE policy is needed.
create policy homi_private_photos_delete
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'homi-private-photos'
    and case
      when name ~ '^profiles/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|jpeg|png|webp)$'
        then split_part(name, '/', 2) = auth.uid()::text
      when name ~ '^households/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|jpeg|png|webp)$'
        then homi_private.is_member(split_part(name, '/', 2)::uuid)
      else false
    end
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

-- Any current household member may manage that household's shared photo.
create function public.homi_set_household_photo(p_household_id uuid, p_photo_path text)
returns text
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_old_path text;
begin
  perform homi_private.require_member(p_household_id);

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
  'Sets a shared photo only for a household the signed-in user belongs to and returns the previous path for cleanup.';

notify pgrst, 'reload schema';
commit;
