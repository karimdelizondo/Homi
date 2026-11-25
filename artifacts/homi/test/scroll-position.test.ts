import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearScrollPositionsForUser,
  getScrollPosition,
  saveScrollPosition,
  scrollPositionKey,
} from '../src/lib/scroll-position';

test('scroll positions are isolated by user, household, and route', () => {
  const userAHome = scrollPositionKey('user-a', 'house-a', '/inventory');
  const userAOtherHouse = scrollPositionKey('user-a', 'house-b', '/inventory');
  const userBOtherAccount = scrollPositionKey('user-b', 'house-a', '/inventory');
  const userAOtherRoute = scrollPositionKey('user-a', 'house-a', '/purchases');
  saveScrollPosition(userAHome, 480);
  saveScrollPosition(userAOtherHouse, 260);
  saveScrollPosition(userBOtherAccount, 100);
  assert.equal(getScrollPosition(userAHome), 480);
  assert.equal(getScrollPosition(userAOtherHouse), 260);
  assert.equal(getScrollPosition(userBOtherAccount), 100);
  assert.equal(getScrollPosition(userAOtherRoute), 0);
  assert.equal(scrollPositionKey(null, 'house-a', '/inventory'), null);
});

test('clearing one account does not clear another account scroll state', () => {
  const userA = scrollPositionKey('user-a', 'house-a', '/inventory');
  const userB = scrollPositionKey('user-b', 'house-b', '/inventory');
  saveScrollPosition(userA, 300);
  saveScrollPosition(userB, 700);
  clearScrollPositionsForUser('user-a');
  assert.equal(getScrollPosition(userA), 0);
  assert.equal(getScrollPosition(userB), 700);
});
