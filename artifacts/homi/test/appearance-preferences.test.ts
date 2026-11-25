import assert from 'node:assert/strict';
import test from 'node:test';
import {
  appearanceModeStorageKey,
  readAppearanceMode,
  writeAppearanceMode,
} from '../src/lib/appearance-preferences';

class MemoryStorage {
  private values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
}

test('dark appearance persists per user and new users default to light', () => {
  const storage = new MemoryStorage();
  assert.equal(readAppearanceMode('user-a', storage), 'light');
  writeAppearanceMode('user-a', 'dark', storage);
  assert.equal(readAppearanceMode('user-a', storage), 'dark');
  assert.equal(readAppearanceMode('user-b', storage), 'light');
  assert.equal(storage.getItem(appearanceModeStorageKey('user-a')), 'dark');
});

test('invalid appearance settings and unavailable storage default to light', () => {
  const storage = new MemoryStorage();
  storage.setItem(appearanceModeStorageKey('user-a'), 'system');
  assert.equal(readAppearanceMode('user-a', storage), 'light');
  assert.equal(readAppearanceMode('user-a', null), 'light');
  assert.equal(writeAppearanceMode('user-a', 'dark', null), 'dark');
});
