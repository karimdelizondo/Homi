// Real-session development security probes. Never logs credentials or responses.
// Requires M1_MEMBER_TEST_* and M1_OUTSIDER_TEST_* Secrets plus Supabase config.
// Creates/deletes only a uniquely named fixture; its audit events are retained.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const report = { testedAt: new Date().toISOString(), target: 'The Kensington Crib', results: [], completed: false };
const supabase = process.env.SUPABASE_URL?.trim().replace(/\/$/, '');
const key = process.env.SUPABASE_PUBLISHABLE_KEY?.trim();
const api = `https://${process.env.REPLIT_DEV_DOMAIN}/api`;
const fixtureName = `M1 security probe ${randomUUID().slice(0, 8)}`;
let member, outsider, householdId, fixture;
const cleanupIds = new Set();
async function request(url, token, method = 'GET', body, direct = false) {
  const res = await fetch(url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(direct ? { apikey: key, Prefer: 'return=representation' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(20000),
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}
function pass(label, detail) {
  report.results.push({ label, result: 'PASS', detail });
  console.log(`PASS ${label}: ${detail}`);
}
function requireStatus(result, status) {
  assert.equal(result.status, status, `Expected HTTP ${status}, received ${result.status}`);
}
async function login(prefix, label) {
  const email = process.env[`${prefix}_EMAIL`], password = process.env[`${prefix}_PASSWORD`];
  assert.ok(email && password && supabase && key && process.env.REPLIT_DEV_DOMAIN, 'Required runtime configuration missing');
  const r = await request(`${supabase}/auth/v1/token?grant_type=password`, null, 'POST', { email: email.trim(), password }, true);
  if (r.status !== 200) {
    const safeCodes = ['invalid_credentials', 'email_not_confirmed', 'user_banned', 'over_request_rate_limit', 'validation_failed', 'unexpected_failure'];
    const providerCode = r.data?.code ?? r.data?.error_code ?? r.data?.error;
    const description = r.data?.error_description;
    // Some Auth deployments use the legacy OAuth error envelope. Classify only
    // known static errors; never log raw provider text or credential values.
    const legacyInvalidCredentials = providerCode === 'invalid_grant' &&
      typeof description === 'string' && /^invalid login credentials\.?$/i.test(description.trim());
    const code = safeCodes.includes(providerCode) ? providerCode :
      legacyInvalidCredentials ? 'invalid_credentials' : 'unclassified_auth_error';
    const detail = `HTTP ${r.status}; ${code}`;
    report.results.push({ label: `${label} verified password sign-in`, result: 'BLOCKED', detail });
    console.log(`BLOCKED ${label} sign-in: ${detail}`);
    return null;
  }
  assert.ok(r.data?.access_token && r.data?.user?.email_confirmed_at, 'Verified test session required');
  pass(`${label} verified password sign-in`, 'HTTP 200; confirmed email');
  return { token: r.data.access_token, id: r.data.user.id };
}
const app = (path, who = member, method = 'GET', body) => request(`${api}${path}`, who.token, method, body);
const rest = (path, who = member, method = 'GET', body) =>
  request(`${supabase}/rest/v1/${path}`, who.token, method, body, true);
function registerUnexpectedCreation(r) {
  if (r.status >= 200 && r.status < 300) {
    const rows = Array.isArray(r.data) ? r.data : [r.data];
    for (const row of rows) if (row?.name === fixtureName && row?.id) cleanupIds.add(row.id);
  }
}
async function denied(label, action, direct = false, creation = false) {
  const r = await action();
  if (creation) registerUnexpectedCreation(r);
  requireStatus(r, 403);
  if (direct) assert.equal(r.data?.code, '42501', 'Expected database permission denial');
  pass(label, direct ? 'HTTP 403; PostgreSQL 42501' : 'HTTP 403');
}
try {
  member = await login('M1_MEMBER_TEST', 'Member');
  outsider = await login('M1_OUTSIDER_TEST', 'Outsider');
  assert.ok(member && outsider, 'Verified member and outsider sign-in required; no household probes performed');
  assert.notEqual(member.id, outsider.id, 'Member and outsider must be different users');
  const homes = await app('/households');
  requireStatus(homes, 200);
  const matches = homes.data.filter((h) => h.name === report.target);
  assert.equal(matches.length, 1, 'Member must see exactly one household matching the target name');
  householdId = matches[0].id;
  const base = `/households/${householdId}`;
  const members = await app(`${base}/members`);
  requireStatus(members, 200);
  assert.ok(members.data.some((m) => m.userId === member.id), 'Positive member missing');
  assert.ok(!members.data.some((m) => m.userId === outsider.id), 'Supplied outsider belongs to target');
  pass('Exact target and distinct non-member identity established', 'Member API confirms target name and membership; outsider absent');
  const outsideHomes = await app('/households', outsider);
  requireStatus(outsideHomes, 200);
  assert.ok(!outsideHomes.data.some((h) => h.id === householdId), 'Target leaked into outsider household list');
  pass('Outsider household listing', 'HTTP 200; target absent');
  const before = await app(`${base}/inventory`);
  requireStatus(before, 200);
  const input = { name: fixtureName, category: 'Other', quantity: 12, unit: 'units', lowThreshold: 5, runningLow: false };
  const created = await app(`${base}/inventory`, member, 'POST', input);
  registerUnexpectedCreation(created);
  requireStatus(created, 201);
  fixture = created.data;
  assert.ok(fixture?.id && fixture.quantity === 12, 'Fixture creation failed');
  pass('Member inventory positive control', 'Existing inventory read HTTP 200; isolated fixture created HTTP 201');
  for (const endpoint of ['summary', 'inventory', 'members', 'activity']) {
    await denied(`Outsider API ${endpoint} read`, () => app(`${base}/${endpoint}`, outsider));
  }
  const dataTables = [
    ['households', 'id'], ['household_members', 'household_id'],
    ['inventory_items', 'household_id'], ['inventory_events', 'household_id'],
  ];
  for (const [table, column] of dataTables) {
    const query = `${table}?select=*&${column}=eq.${householdId}`;
    const allowed = await rest(query);
    requireStatus(allowed, 200);
    assert.ok(Array.isArray(allowed.data) && allowed.data.length > 0, 'Member positive rows missing');
    const hidden = await rest(query, outsider);
    requireStatus(hidden, 200);
    assert.deepEqual(hidden.data, [], 'Outsider received protected rows');
    pass(`Authenticated RLS ${table}`, 'Member sees target rows; outsider HTTP 200 with zero rows');
  }
  const itemPath = `${base}/inventory/${fixture.id}`;
  const update = { ...input, quantity: 3, runningLow: true, version: fixture.version };
  await denied('Outsider API create', () => app(`${base}/inventory`, outsider, 'POST', input), false, true);
  await denied('Outsider API update actual fixture', () => app(itemPath, outsider, 'PATCH', update));
  await denied('Outsider API consume actual fixture', () => app(`${itemPath}/consume`, outsider, 'POST', { amount: 1, idempotencyKey: randomUUID() }));
  await denied('Outsider API delete actual fixture', () => app(itemPath, outsider, 'DELETE'));
  await denied('Outsider API invitation creation', () => app(`${base}/invites`, outsider, 'POST', {}));
  const rpcInput = {
    p_household_id: householdId, p_name: fixtureName, p_category: 'Other',
    p_quantity: 3, p_unit: 'units', p_low_threshold: 5, p_running_low: true,
  };
  for (const [name, body] of [
    ['homi_create_item', rpcInput],
    ['homi_update_item', { ...rpcInput, p_item_id: fixture.id, p_version: fixture.version }],
    ['homi_consume_item', { p_household_id: householdId, p_item_id: fixture.id, p_amount: 1, p_idempotency_key: randomUUID() }],
    ['homi_delete_item', { p_household_id: householdId, p_item_id: fixture.id }],
  ]) {
    await denied(`Outsider direct RPC ${name}`, () => rest(`rpc/${name}`, outsider, 'POST', body), true, name === 'homi_create_item');
  }
  const row = { household_id: householdId, name: fixtureName, category: 'Other', quantity: 1, unit: 'units', low_threshold: 0, running_low: false };
  for (const [label, path, method, body] of [
    ['INSERT', 'inventory_items', 'POST', row],
    ['UPDATE', `inventory_items?id=eq.${fixture.id}`, 'PATCH', { quantity: 3 }],
    ['DELETE', `inventory_items?id=eq.${fixture.id}`, 'DELETE', undefined],
  ]) {
    await denied(`Outsider direct table ${label}`, () => rest(path, outsider, method, body), true, method === 'POST');
    await denied(`Member cannot bypass RPC with direct table ${label}`, () => rest(path, member, method, body), true, method === 'POST');
  }
  const after = await app(`${base}/inventory`);
  requireStatus(after, 200);
  const current = after.data.find((item) => item.id === fixture.id);
  assert.deepEqual(current, fixture, 'Fixture changed during unauthorized probes');
  const canonical = (rows) => [...rows].sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(canonical(after.data.filter((i) => !cleanupIds.has(i.id))), canonical(before.data),
    'Pre-existing inventory changed during test window; inspect for concurrent activity');
  pass('No unauthorized inventory changes', 'Fixture unchanged, including version; pre-existing inventory matches before/after');
  const config = await request(`${api}/config`);
  requireStatus(config, 200);
  assert.equal(config.data.livePurchasingEnabled, false);
  assert.equal(process.env.DISABLE_LIVE_PURCHASING, 'true');
  pass('Purchasing safeguards', 'Backend reports false; runtime disable flag remains true');
  report.completed = true;
} catch (error) {
  // Only our controlled assertion messages are logged, never provider responses.
  const detail = error?.code === 'ERR_ASSERTION' ? error.message.split('\n')[0] : 'Network/configuration failure; no provider details logged';
  report.results.push({ label: 'Run stopped', result: 'BLOCKED_OR_FAILED', detail });
  console.log(`STOP: ${detail}`);
  process.exitCode = 1;
} finally {
  if (member && householdId && cleanupIds.size) {
    for (const id of cleanupIds) {
      try {
        const r = await app(`/households/${householdId}/inventory/${id}`, member, 'DELETE');
        requireStatus(r, 204);
        const history = await rest(`inventory_events?select=event_type&household_id=eq.${householdId}&item_id=eq.${id}`);
        requireStatus(history, 200);
        assert.ok(history.data.some((event) => event.event_type === 'deleted'), 'Deletion audit missing');
        pass('Fixture cleanup and retained history', 'Member DELETE HTTP 204; deletion event retained');
      } catch {
        report.completed = false;
        report.results.push({ label: 'Fixture cleanup', result: 'FAIL', detail: 'Manual review required for uniquely named M1 security probe item' });
        console.log('FAIL fixture cleanup; review the M1 security probe item only.');
        process.exitCode = 1;
      }
    }
  }
  for (const who of [member, outsider]) {
    if (!who) continue;
    try {
      const r = await request(`${supabase}/auth/v1/logout?scope=local`, who.token, 'POST', undefined, true);
      pass('Test session local sign-out', `HTTP ${r.status}`);
    } catch { console.log('Test session logout network failure; no credentials logged.'); }
  }
  writeFileSync(new URL('../../docs/M1_SECURITY_RESULTS.json', import.meta.url), `${JSON.stringify(report, null, 2)}\n`);
}
