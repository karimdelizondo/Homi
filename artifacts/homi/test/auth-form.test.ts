import test from 'node:test';
import assert from 'node:assert/strict';
import { validAuthForm, authErrorMessage, verificationRequest, authRedirectUrl } from '../src/lib/auth-form';

test('resend requests signup verification with the current Homi origin', () => {
  assert.deepEqual(verificationRequest(' test@example.test ', 'https://homi-test.replit.dev', '/'), {
    type: 'signup', email: 'test@example.test',
    options: { emailRedirectTo: 'https://homi-test.replit.dev/' },
  });
  assert.equal(authRedirectUrl('https://homi-test.replit.dev', '/homi/'), 'https://homi-test.replit.dev/homi/');
});
test('delivery restrictions and rate limits show actionable errors', () => {
  assert.match(authErrorMessage({ code: 'email_address_not_authorized' }), /cannot send/);
  assert.match(authErrorMessage({ code: 'over_email_send_rate_limit' }), /wait/);
});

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
