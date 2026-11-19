import test from 'node:test';
import assert from 'node:assert/strict';
import { validAuthForm, authErrorMessage } from '../src/lib/auth-form';

test('login leaves password validity to Supabase rather than signup rules', () => {
  assert.equal(validAuthForm('login', 'test@example.test', 'short', ''), true);
  assert.equal(validAuthForm('login', 'test@example.test', '', ''), false);
});
test('registration keeps its existing eight-character and name requirements', () => {
  assert.equal(validAuthForm('register', 'test@example.test', 'short', 'Test'), false);
  assert.equal(validAuthForm('register', 'test@example.test', 'long-password', ''), false);
  assert.equal(validAuthForm('register', 'test@example.test', 'long-password', 'Test'), true);
});
test('recovery needs an email, not a password', () => {
  assert.equal(validAuthForm('forgot', 'test@example.test', '', ''), true);
  assert.equal(validAuthForm('forgot', '', '', ''), false);
});
test('invalid credentials explain environment separation without exposing accounts', () => {
  assert.match(authErrorMessage({ code: 'invalid_credentials' }), /this Homi environment/);
});
test('confirmation and network failures remain explicit', () => {
  assert.match(authErrorMessage({ code: 'email_not_confirmed' }), /not verified/);
  assert.match(authErrorMessage(null), /connection/);
  assert.equal(authErrorMessage(new Error('Network unavailable')), 'Network unavailable');
});
