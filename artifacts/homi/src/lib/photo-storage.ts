import type { SupabaseClient } from '@supabase/supabase-js';

export const PHOTO_BUCKET = 'homi-private-photos';
export const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
export const PHOTO_ACCEPT = 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp';
export const PHOTO_URL_TTL_SECONDS = 15 * 60;

const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_DIMENSION = 1600;

type PhotoOwner =
  | { kind: 'profile'; ownerId: string }
  | { kind: 'household'; ownerId: string };

type CleanupItem = { cleanup_id: string; object_path: string };

export class PhotoStorageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PhotoStorageError';
  }
}

type SupabasePhotoFailure = {
  code?: string;
  message?: string;
  status?: number;
  statusCode?: string | number;
};

function failureStatus(error: SupabasePhotoFailure): number | null {
  const value = error.status ?? Number(error.statusCode);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function logPhotoFailure(stage: string, error: SupabasePhotoFailure): void {
  // Keep diagnostics useful without logging filenames, household IDs, URLs, or tokens.
  console.error('[Homi photo] Supabase operation failed', {
    stage,
    code: error.code ?? null,
    status: failureStatus(error),
  });
}

function needsPhotoMigration(error: SupabasePhotoFailure): boolean {
  const status = failureStatus(error);
  return ['PGRST202', 'PGRST204', 'PGRST205', '42P01', '42703', '42883'].includes(error.code ?? '') ||
    /bucket.*not found/i.test(error.message ?? '') ||
    (status === 404 && /bucket|object/i.test(error.message ?? ''));
}

function photoFailure(
  stage: string,
  error: SupabasePhotoFailure,
  ownerKind: PhotoOwner['kind'],
): PhotoStorageError {
  logPhotoFailure(stage, error);
  const status = failureStatus(error);
  const code = error.code;
  const detail = code ? ` Supabase code: ${code}.` : status ? ` HTTP status: ${status}.` : '';

  if (needsPhotoMigration(error)) {
    return new PhotoStorageError(
      `Photo storage or its RPCs are missing from the Supabase project connected to Homi. Confirm migration 010 is installed in that project.${detail}`,
    );
  }
  if (status === 401) {
    return new PhotoStorageError('Your Supabase sign-in is missing or expired. Sign in again, then retry.');
  }
  if (code === '42501' || status === 403 || /row-level security|permission denied|not authorized/i.test(error.message ?? '')) {
    return new PhotoStorageError(
      ownerKind === 'household'
        ? `Supabase denied this household photo operation. Confirm you are signed in as a household admin and that the private Storage policies are installed.${detail}`
        : `Supabase denied this profile photo operation. Confirm you are signed in and that the private Storage policies are installed.${detail}`,
    );
  }
  if (status === 413 || /too large|entity too large/i.test(error.message ?? '')) {
    return new PhotoStorageError('Supabase rejected this image because it exceeds the 5 MB photo limit.');
  }
  if (/fetch|network|failed to connect/i.test(error.message ?? '')) {
    return new PhotoStorageError('Could not reach Supabase photo storage. Check your connection and retry.');
  }
  const diagnostic = code ? ` Supabase code: ${code}.` : status ? ` HTTP status: ${status}.` : '';
  return new PhotoStorageError(
    `Supabase could not ${stage}.${diagnostic} Retry once; if it continues, share this error code with support.`,
  );
}

async function verifySignedInProject(
  client: SupabaseClient,
  owner: PhotoOwner,
): Promise<void> {
  const { data, error } = await client.auth.getSession();
  if (error) throw photoFailure('check sign-in', error, owner.kind);
  const userId = data.session?.user.id;
  if (!userId) {
    throw new PhotoStorageError('Your Homi sign-in has expired. Sign in again before saving a photo.');
  }
  if (owner.kind === 'profile' && owner.ownerId !== userId) {
    throw new PhotoStorageError('This profile photo does not belong to the signed-in account.');
  }

  // This read-only RPC verifies migration 010 is installed on the same
  // Supabase project the browser client is currently using before uploading.
  const { error: setupError } = await client.rpc('homi_list_photo_cleanup');
  if (setupError) throw photoFailure('verify photo setup', setupError, owner.kind);
}

export function validatePhotoFile(file: File): void {
  if (!ALLOWED_TYPES.has(file.type)) {
    throw new PhotoStorageError('Choose a JPG, PNG, or WebP image.');
  }
  if (file.size > PHOTO_MAX_BYTES) {
    throw new PhotoStorageError('Choose an image no larger than 5 MB.');
  }
  if (file.size === 0) {
    throw new PhotoStorageError('This image is empty. Choose another file.');
  }
}

function extensionFor(type: string): string {
  if (type === 'image/jpeg') return 'jpg';
  if (type === 'image/png') return 'png';
  if (type === 'image/webp') return 'webp';
  throw new PhotoStorageError('This image format is not supported.');
}

export async function preparePhotoFile(source: File): Promise<File> {
  validatePhotoFile(source);
  const objectUrl = URL.createObjectURL(source);
  try {
    const image = new Image();
    image.src = objectUrl;
    await image.decode();

    const scale = Math.min(1, MAX_DIMENSION / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new PhotoStorageError('Your browser could not prepare this image.');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);

    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, 'image/webp', 0.84);
    });
    if (!blob) throw new PhotoStorageError('Your browser could not prepare this image.');
    if (!ALLOWED_TYPES.has(blob.type)) {
      throw new PhotoStorageError('Your browser could not create a supported image.');
    }
    if (blob.size > PHOTO_MAX_BYTES) {
      throw new PhotoStorageError('The prepared image is still larger than 5 MB. Choose a smaller image.');
    }

    return new File([blob], `${crypto.randomUUID()}.${extensionFor(blob.type)}`, {
      type: blob.type,
      lastModified: Date.now(),
    });
  } catch (error) {
    if (error instanceof PhotoStorageError) throw error;
    throw new PhotoStorageError('This image could not be opened. Choose another file.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function uploadPhoto(
  client: SupabaseClient,
  owner: PhotoOwner,
  file: File,
): Promise<{ photoPath: string; cleanupComplete: boolean }> {
  validatePhotoFile(file);
  if (owner.kind === 'profile') await verifySignedInProject(client, owner);
  const prefix = owner.kind === 'profile' ? 'profiles' : 'households';
  const photoPath = `${prefix}/${owner.ownerId}/${file.name}`;
  const { error: uploadError } = await client.storage.from(PHOTO_BUCKET).upload(photoPath, file, {
    cacheControl: '900',
    contentType: file.type,
    upsert: false,
  });
  if (uploadError) {
    throw photoFailure('upload the image', uploadError, owner.kind);
  }

  const rpcName = owner.kind === 'profile' ? 'homi_set_profile_photo' : 'homi_set_household_photo';
  const args = owner.kind === 'profile'
    ? { p_photo_path: photoPath }
    : { p_household_id: owner.ownerId, p_photo_path: photoPath };
  const { error: saveError } = await client.rpc(rpcName, args);
  if (saveError) {
    const { error: cleanupError } = await client.storage.from(PHOTO_BUCKET).remove([photoPath]);
    if (cleanupError) logPhotoFailure('remove an unlinked upload', cleanupError);
    throw photoFailure('save the photo reference', saveError, owner.kind);
  }

  return { photoPath, cleanupComplete: await drainPhotoCleanup(client) };
}

export async function removePhoto(
  client: SupabaseClient,
  owner: PhotoOwner,
): Promise<{ cleanupComplete: boolean }> {
  if (owner.kind === 'profile') await verifySignedInProject(client, owner);
  const rpcName = owner.kind === 'profile' ? 'homi_set_profile_photo' : 'homi_set_household_photo';
  const args = owner.kind === 'profile'
    ? { p_photo_path: null }
    : { p_household_id: owner.ownerId, p_photo_path: null };
  const { error } = await client.rpc(rpcName, args);
  if (error) {
    throw photoFailure('remove the photo reference', error, owner.kind);
  }
  return { cleanupComplete: await drainPhotoCleanup(client) };
}

export async function drainPhotoCleanup(client: SupabaseClient): Promise<boolean> {
  // The SQL RPC returns bounded batches. Stop after ten batches so a corrupted
  // or unexpectedly large queue cannot hold a request indefinitely.
  for (let batch = 0; batch < 10; batch += 1) {
    const { data, error } = await client.rpc('homi_list_photo_cleanup');
    if (error) {
      logPhotoFailure('read the cleanup queue', error);
      return false;
    }
    const rows = (data ?? []) as CleanupItem[];
    if (rows.length === 0) return true;

    let allFinished = true;
    for (const row of rows) {
      const { error: removeError } = await client.storage.from(PHOTO_BUCKET).remove([row.object_path]);
      if (removeError) logPhotoFailure('remove an old private photo', removeError);
      const { error: finishError } = await client.rpc('homi_finish_photo_cleanup', {
        p_cleanup_id: row.cleanup_id,
      });
      if (removeError || finishError) {
        if (finishError) logPhotoFailure('finish photo cleanup', finishError);
        allFinished = false;
      }
    }
    if (!allFinished) return false;
  }
  return false;
}
