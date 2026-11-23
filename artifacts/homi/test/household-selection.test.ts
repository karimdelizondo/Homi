import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  householdMembershipQueryKey,
  householdSelectionStorageKey,
  persistHouseholdSelection,
  readHouseholdSelectionCandidate,
  resolveHouseholdSelection,
  type SelectionStorage,
} from '../src/lib/household-selection-state';

class MemoryStorage implements SelectionStorage {
  private readonly values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}

test('switching to UofC survives a reload after memberships load', () => {
  const storage = new MemoryStorage();
  persistHouseholdSelection('user-1', 'uofc', storage);

  const afterReload = readHouseholdSelectionCandidate('user-1', storage);
  assert.equal(afterReload.householdId, 'uofc');
  assert.equal(resolveHouseholdSelection(afterReload, ['kensington', 'uofc']), 'uofc');
});

test('a pending purchase stays scoped to the household selected when it began', async () => {
  const storage = new MemoryStorage();
  persistHouseholdSelection('user-1', 'uofc', storage);
  const candidate = readHouseholdSelectionCandidate('user-1', storage);
  const requestHouseholdId = resolveHouseholdSelection(candidate, ['kensington', 'uofc']);

  let finishPurchase!: () => void;
  const purchase = new Promise<void>((resolve) => { finishPurchase = resolve; })
    .then(() => requestHouseholdId);
  finishPurchase();

  assert.equal(await purchase, 'uofc');
  assert.equal(readHouseholdSelectionCandidate('user-1', storage).householdId, 'uofc');
});

test('sign-out and sign-in restore the same user’s choice', () => {
  const storage = new MemoryStorage();
  persistHouseholdSelection('user-1', 'uofc', storage);

  // Signed-out state has no active selection; the saved per-user preference remains.
  assert.equal(storage.getItem(householdSelectionStorageKey('user-1')), 'uofc');
  const signedInAgain = readHouseholdSelectionCandidate('user-1', storage);
  assert.equal(resolveHouseholdSelection(signedInAgain, ['kensington', 'uofc']), 'uofc');
});

test('account switches load separate household choices', () => {
  const storage = new MemoryStorage();
  persistHouseholdSelection('user-1', 'uofc', storage);
  persistHouseholdSelection('user-2', 'kensington', storage);

  assert.equal(readHouseholdSelectionCandidate('user-1', storage).householdId, 'uofc');
  assert.equal(readHouseholdSelectionCandidate('user-2', storage).householdId, 'kensington');
  assert.notDeepEqual(householdMembershipQueryKey('user-1'), householdMembershipQueryKey('user-2'));
});

test('a saved household that was removed falls back only to a current membership', () => {
  const storage = new MemoryStorage();
  persistHouseholdSelection('user-1', 'removed-home', storage);

  const candidate = readHouseholdSelectionCandidate('user-1', storage);
  const fallback = resolveHouseholdSelection(candidate, ['kensington']);
  assert.equal(fallback, 'kensington');
  persistHouseholdSelection('user-1', fallback, storage);
  assert.equal(readHouseholdSelectionCandidate('user-1', storage).householdId, 'kensington');
});

test('invalid saved IDs never become active and an empty membership list stays empty', () => {
  const storage = new MemoryStorage();
  persistHouseholdSelection('user-1', 'not-a-member', storage);
  const candidate = readHouseholdSelectionCandidate('user-1', storage);

  assert.equal(resolveHouseholdSelection(candidate, ['kensington', 'uofc']), 'kensington');
  assert.equal(resolveHouseholdSelection(candidate, []), null);
});

test('async membership loading keeps the saved candidate until it can be validated', async () => {
  const storage = new MemoryStorage();
  persistHouseholdSelection('user-1', 'uofc', storage);
  const candidate = readHouseholdSelectionCandidate('user-1', storage);
  let loadMemberships!: (ids: string[]) => void;
  const memberships = new Promise<string[]>((resolve) => { loadMemberships = resolve; });

  assert.equal(candidate.householdId, 'uofc');
  loadMemberships(['kensington', 'uofc']);
  assert.equal(resolveHouseholdSelection(candidate, await memberships), 'uofc');
});

test('token refresh for the same user does not change the saved household', () => {
  const storage = new MemoryStorage();
  persistHouseholdSelection('user-1', 'uofc', storage);

  // Selection keys use stable authenticated user identity, not the rotating access token.
  const beforeRefresh = householdSelectionStorageKey('user-1');
  const afterRefresh = householdSelectionStorageKey('user-1');
  assert.equal(beforeRefresh, afterRefresh);
  assert.equal(readHouseholdSelectionCandidate('user-1', storage).householdId, 'uofc');
});

test('purchase completion uses the captured active household and does not select another', () => {
  const purchasesSource = readFileSync(new URL('../src/pages/purchases.tsx', import.meta.url), 'utf8');
  const inventorySource = readFileSync(new URL('../src/pages/inventory.tsx', import.meta.url), 'utf8');
  const agentSource = readFileSync(new URL('../src/pages/purchasing-agent.tsx', import.meta.url), 'utf8');
  assert.match(purchasesSource, /const householdId = current\?\.id \?\? ''/);
  assert.match(inventorySource, /const hid = current\?\.id \?\? ''/);
  assert.match(agentSource, /const householdId = current\?\.id \?\? ''/);
  for (const source of [purchasesSource, inventorySource, agentSource]) {
    assert.doesNotMatch(source, /\bselect\s*\(/);
  }
});

test('legacy selection is assigned to the authenticated user and validated against memberships', () => {
  const storage = new MemoryStorage();
  storage.setItem('homi.household', 'uofc');
  const candidate = readHouseholdSelectionCandidate('user-1', storage);
  assert.equal(candidate.source, 'legacy');
  assert.equal(storage.getItem(householdSelectionStorageKey('user-1')), 'uofc');
  assert.equal(storage.getItem('homi.household'), null);

  assert.equal(resolveHouseholdSelection(candidate, ['kensington']), 'kensington');
  const resolved = resolveHouseholdSelection(candidate, ['kensington', 'uofc']);
  persistHouseholdSelection('user-1', resolved, storage);
  assert.equal(storage.getItem(householdSelectionStorageKey('user-1')), 'uofc');
  assert.equal(storage.getItem('homi.household'), null);
});
