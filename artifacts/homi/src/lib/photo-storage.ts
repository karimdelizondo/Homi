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

function needsPhotoMigration(error: { code?: string; message?: string }): boolean {
  return ['PGRST202', 'PGRST204', 'PGRST205', '42P01', '42703', '42883'].includes(error.code ?? '') ||
    /bucket.*not found/i.test(error.message ?? '');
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
  const prefix = owner.kind === 'profile' ? 'profiles' : 'households';
  const photoPath = `${prefix}/${owner.ownerId}/${file.name}`;
  const { error: uploadError } = await client.storage.from(PHOTO_BUCKET).upload(photoPath, file, {
    cacheControl: '900',
    contentType: file.type,
    upsert: false,
  });
  if (uploadError) {
    if (needsPhotoMigration(uploadError)) {
      throw new PhotoStorageError('Photo storage is not set up yet. The reviewed development migration must be applied first.');
    }
    throw new PhotoStorageError('The photo could not be uploaded. Check your connection and try again.');
  }

  const rpcName = owner.kind === 'profile' ? 'homi_set_profile_photo' : 'homi_set_household_photo';
  const args = owner.kind === 'profile'
    ? { p_photo_path: photoPath }
    : { p_household_id: owner.ownerId, p_photo_path: photoPath };
  const { error: saveError } = await client.rpc(rpcName, args);
  if (saveError) {
    await client.storage.from(PHOTO_BUCKET).remove([photoPath]);
    throw new PhotoStorageError(
      needsPhotoMigration(saveError)
        ? 'Photo storage is not set up yet. The reviewed development migration must be applied first.'
        : saveError.code === '42501'
          ? 'You no longer have permission to change this photo.'
          : 'The photo was uploaded but could not be saved. Please try again.',
    );
  }

  return { photoPath, cleanupComplete: await drainPhotoCleanup(client) };
}

export async function removePhoto(
  client: SupabaseClient,
  owner: PhotoOwner,
): Promise<{ cleanupComplete: boolean }> {
  const rpcName = owner.kind === 'profile' ? 'homi_set_profile_photo' : 'homi_set_household_photo';
  const args = owner.kind === 'profile'
    ? { p_photo_path: null }
    : { p_household_id: owner.ownerId, p_photo_path: null };
  const { error } = await client.rpc(rpcName, args);
  if (error) {
    throw new PhotoStorageError(
      needsPhotoMigration(error)
        ? 'Photo storage is not set up yet. The reviewed development migration must be applied first.'
        : error.code === '42501'
          ? 'You no longer have permission to remove this photo.'
          : 'The photo could not be removed. Please try again.',
    );
  }
  return { cleanupComplete: await drainPhotoCleanup(client) };
}

export async function drainPhotoCleanup(client: SupabaseClient): Promise<boolean> {
  // The SQL RPC returns bounded batches. Stop after ten batches so a corrupted
  // or unexpectedly large queue cannot hold a request indefinitely.
  for (let batch = 0; batch < 10; batch += 1) {
    const { data, error } = await client.rpc('homi_list_photo_cleanup');
    if (error) return needsPhotoMigration(error);
    const rows = (data ?? []) as CleanupItem[];
    if (rows.length === 0) return true;

    let allFinished = true;
    for (const row of rows) {
      await client.storage.from(PHOTO_BUCKET).remove([row.object_path]);
      const { error: finishError } = await client.rpc('homi_finish_photo_cleanup', {
        p_cleanup_id: row.cleanup_id,
      });
      if (finishError) allFinished = false;
    }
    if (!allFinished) return false;
  }
  return false;
}
