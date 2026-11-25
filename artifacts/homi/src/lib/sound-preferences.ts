export type SoundCue =
  | 'navigation'
  | 'simulated-purchase'
  | 'restock'
  | 'consume'
  | 'approval'
  | 'notification'
  | 'ai-complete'
  | 'error';

export type SoundPreferences = {
  enabled: boolean;
  navigationEnabled: boolean;
  volume: number;
};

type PreferenceStorage = Pick<Storage, 'getItem' | 'setItem'>;

export const DEFAULT_SOUND_PREFERENCES: Readonly<SoundPreferences> = Object.freeze({
  enabled: false,
  navigationEnabled: true,
  volume: 0.25,
});

const STORAGE_PREFIX = 'homi.sound-preferences.v1.';
const SOUND_EVENT_DEDUPE_MS = 5_000;

function browserStorage(): PreferenceStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function soundPreferencesStorageKey(userId: string): string {
  return `${STORAGE_PREFIX}${userId}`;
}

export function normalizeSoundPreferences(value: unknown): SoundPreferences {
  if (!value || typeof value !== 'object') return { ...DEFAULT_SOUND_PREFERENCES };
  const candidate = value as Partial<SoundPreferences>;
  return {
    enabled: candidate.enabled === true,
    navigationEnabled: candidate.navigationEnabled !== false,
    volume: typeof candidate.volume === 'number' && Number.isFinite(candidate.volume)
      ? Math.min(1, Math.max(0, candidate.volume))
      : DEFAULT_SOUND_PREFERENCES.volume,
  };
}

export function readSoundPreferences(
  userId: string | null,
  storage: PreferenceStorage | null = browserStorage(),
): SoundPreferences {
  if (!userId || !storage) return { ...DEFAULT_SOUND_PREFERENCES };
  try {
    const raw = storage.getItem(soundPreferencesStorageKey(userId));
    return raw ? normalizeSoundPreferences(JSON.parse(raw)) : { ...DEFAULT_SOUND_PREFERENCES };
  } catch {
    return { ...DEFAULT_SOUND_PREFERENCES };
  }
}

export function writeSoundPreferences(
  userId: string | null,
  preferences: SoundPreferences,
  storage: PreferenceStorage | null = browserStorage(),
): SoundPreferences {
  const normalized = normalizeSoundPreferences(preferences);
  if (!userId || !storage) return normalized;
  try {
    storage.setItem(soundPreferencesStorageKey(userId), JSON.stringify(normalized));
  } catch {
    // Preferences still apply for the current view when browser storage is unavailable.
  }
  return normalized;
}

export function canPlaySound(preferences: SoundPreferences, cue: SoundCue): boolean {
  return preferences.enabled
    && preferences.volume > 0
    && (cue !== 'navigation' || preferences.navigationEnabled);
}

export function claimSoundEvent(
  eventKey: string | undefined,
  now: number,
  recentEvents: Map<string, number>,
): boolean {
  if (!eventKey) return true;
  for (const [key, timestamp] of recentEvents) {
    if (now - timestamp > SOUND_EVENT_DEDUPE_MS) recentEvents.delete(key);
  }
  if (recentEvents.has(eventKey)) return false;
  recentEvents.set(eventKey, now);
  return true;
}

/**
 * The first successful notifications snapshot hydrates IDs silently. Only IDs
 * added to later snapshots are eligible for a notification sound.
 */
export function collectNewNotificationIds(
  currentIds: string[],
  knownIds: Set<string>,
  initialized: boolean,
): string[] {
  const fresh = initialized ? currentIds.filter((id) => !knownIds.has(id)) : [];
  currentIds.forEach((id) => knownIds.add(id));
  while (knownIds.size > 256) {
    const oldest = knownIds.values().next().value;
    if (oldest === undefined) break;
    knownIds.delete(oldest);
  }
  return fresh;
}
