export type AppearanceMode = 'light' | 'dark';

type PreferenceStorage = Pick<Storage, 'getItem' | 'setItem'>;

const STORAGE_PREFIX = 'homi.appearance-mode.v1.';

function browserStorage(): PreferenceStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function appearanceModeStorageKey(userId: string): string {
  return `${STORAGE_PREFIX}${userId}`;
}

export function readAppearanceMode(
  userId: string | null,
  storage: PreferenceStorage | null = browserStorage(),
): AppearanceMode {
  if (!userId || !storage) return 'light';
  try {
    return storage.getItem(appearanceModeStorageKey(userId)) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function writeAppearanceMode(
  userId: string | null,
  mode: AppearanceMode,
  storage: PreferenceStorage | null = browserStorage(),
): AppearanceMode {
  if (userId && storage) {
    try {
      storage.setItem(appearanceModeStorageKey(userId), mode);
    } catch {
      // The selection remains active for the current view.
    }
  }
  return mode;
}
