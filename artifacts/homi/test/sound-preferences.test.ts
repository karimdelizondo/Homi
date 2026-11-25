import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canPlaySound,
  claimSoundEvent,
  collectNewNotificationIds,
  DEFAULT_SOUND_PREFERENCES,
  normalizeSoundPreferences,
  readSoundPreferences,
  soundPreferencesStorageKey,
  writeSoundPreferences,
} from '../src/lib/sound-preferences';

class MemoryStorage {
  private values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
}

test('sound effects default off and stay separate for each account in this browser', () => {
  const storage = new MemoryStorage();
  assert.deepEqual(readSoundPreferences('user-a', storage), DEFAULT_SOUND_PREFERENCES);
  writeSoundPreferences('user-a', { enabled: true, navigationEnabled: false, volume: 0.4 }, storage);
  assert.deepEqual(readSoundPreferences('user-a', storage), {
    enabled: true,
    navigationEnabled: false,
    volume: 0.4,
  });
  assert.deepEqual(readSoundPreferences('user-b', storage), DEFAULT_SOUND_PREFERENCES);
  assert.equal(storage.getItem(soundPreferencesStorageKey('user-a')) !== null, true);
});

test('invalid stored sound preferences safely fall back and volume remains bounded', () => {
  const storage = new MemoryStorage();
  storage.setItem(soundPreferencesStorageKey('broken'), '{');
  assert.deepEqual(readSoundPreferences('broken', storage), DEFAULT_SOUND_PREFERENCES);
  assert.deepEqual(normalizeSoundPreferences({ enabled: true, navigationEnabled: true, volume: 8 }), {
    enabled: true,
    navigationEnabled: true,
    volume: 1,
  });
});

test('master sound and navigation preferences gate playback independently', () => {
  assert.equal(canPlaySound(DEFAULT_SOUND_PREFERENCES, 'simulated-purchase'), false);
  assert.equal(canPlaySound({ enabled: true, navigationEnabled: false, volume: 0.25 }, 'navigation'), false);
  assert.equal(canPlaySound({ enabled: true, navigationEnabled: false, volume: 0.25 }, 'approval'), true);
  assert.equal(canPlaySound({ enabled: true, navigationEnabled: true, volume: 0 }, 'error'), false);
});

test('sound event claims suppress rapid duplicate feedback', () => {
  const recent = new Map<string, number>();
  assert.equal(claimSoundEvent('purchase:proposal-1', 100, recent), true);
  assert.equal(claimSoundEvent('purchase:proposal-1', 200, recent), false);
  assert.equal(claimSoundEvent('purchase:proposal-1', 6_000, recent), true);
  assert.equal(claimSoundEvent(undefined, 6_001, recent), true);
});

test('notification hydration is silent; only unseen later IDs are returned', () => {
  const known = new Set<string>();
  assert.deepEqual(collectNewNotificationIds(['old-1', 'old-2'], known, false), []);
  assert.deepEqual([...known].sort(), ['old-1', 'old-2']);
  assert.deepEqual(collectNewNotificationIds(['old-1', 'old-2', 'new-1'], known, true), ['new-1']);
  assert.deepEqual(collectNewNotificationIds(['old-1', 'old-2', 'new-1'], known, true), []);
});
