# Household and profile photos

## Current status

The app implementation and Supabase migration draft are prepared. Migration
`010_private_photos.sql` has **not** been run, and no Supabase bucket, schema,
or policy has been changed.

## Implementation

- Household and profile photos use Supabase Storage in the private
  `homi-private-photos` bucket.
- The app accepts JPEG, PNG, and WebP files up to 5 MiB. It previews images
  before saving and resizes/compresses them in the browser.
- The database stores only private Storage paths. The app requests 15-minute
  signed URLs for display.
- Storage policies and photo-setting RPCs restrict profile updates to the
  signed-in user and shared household-photo changes to household admins.
  Household members can view their household photo but cannot upload, replace,
  or delete it.
- Replaced and removed image paths are queued transactionally. The signed-in
  app removes files through the Supabase Storage API and acknowledges cleanup
  only after the object is gone. Household deletion queues household-folder
  images before deleting the household row, so failed file cleanup can be
  retried.
- The API temporarily returns null photo paths if the migration is not yet
  installed. Existing household and roommate screens therefore continue to
  work before the manual migration step.

## Verification

Passed:

- OpenAPI code generation and library type checks.
- Full workspace `pnpm run typecheck`.
- Production Vite build completed. It emitted source-map resolution messages for
  existing UI files and the existing large-bundle advisory; neither blocked the
  build.
- API and Homi workflows restarted successfully.
- Existing household, inventory, activity, and notification API requests
  returned HTTP 200 in the running preview logs.
- Static migration review found no destructive table/data statements or direct
  edits to Supabase's managed Storage object table; `git diff --check` passed.
- The screenshot check loaded the sign-in page without a current browser
  console error.

Not yet verified:

- Running migration 010 in Supabase and confirming the private bucket/policies.
- Signed-in upload, replacement, removal, refresh persistence, or household
  sharing.
- Cross-household read denial and attempts to change another user's profile
  photo.
- Storage cleanup and retry after household deletion.
- Signed-in mobile layout and all three themes.

These checks require the reviewed development migration to be applied first.
No photo security or persistence test is being claimed as passed yet.
