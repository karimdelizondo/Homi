// Checks signed-out access only. This does NOT prove authenticated outsider RLS.
// Usage: node scripts/src/check-m1-anonymous-security.mjs <household-uuid>
// Secret configuration is consumed in memory and never printed.
import { randomUUID } from 'node:crypto';

const householdId = process.argv[2];
const domain = process.env.REPLIT_DEV_DOMAIN;
const supabase = process.env.SUPABASE_URL?.trim().replace(/\/$/, '');
const key = process.env.SUPABASE_PUBLISHABLE_KEY?.trim();
if (!/^[0-9a-f-]{36}$/i.test(householdId ?? '') || !domain || !supabase || !key) {
  console.error('Missing UUID or runtime configuration; no checks performed.');
  process.exit(1);
}
const base = `https://${domain}/api`;
const absentItem = randomUUID(); // Never target a real item for mutation probes.
const item = { name: 'Security probe', category: 'Other', quantity: 1, unit: 'units', lowThreshold: 0, runningLow: false };
let failed = false;
async function check(label, url, { method = 'GET', headers = {}, body } = {}, expectedStatuses, expectedCode) {
  try {
    const response = await fetch(url, {
      method, headers: { 'Content-Type': 'application/json', ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(15000),
    });
    const data = await response.json().catch(() => null);
    const pass = expectedStatuses.includes(response.status) && (!expectedCode || data?.code === expectedCode);
    if (!pass) failed = true;
    // Never log response bodies, household contents, headers, or credentials.
    console.log(`${pass ? 'PASS' : 'FAIL'} ${label}: HTTP ${response.status}${expectedCode ? `; expected permission code ${data?.code === expectedCode ? 'matched' : 'NOT matched'}` : ''}`);
    if (!pass) throw new Error('Unexpected access result');
  } catch {
    failed = true;
    console.log(`STOP ${label}: unexpected result or network failure; investigate before further probes.`);
    process.exit(1);
  }
}
for (const [authLabel, headers] of [
  ['no bearer', {}],
  ['invalid bearer', { Authorization: 'Bearer homi-invalid-security-test' }],
]) {
  const home = `${base}/households/${householdId}`;
  for (const endpoint of ['members', 'summary', 'inventory', 'activity']) {
    await check(`API ${authLabel} GET ${endpoint}`, `${home}/${endpoint}`, { headers }, [401]);
  }
  for (const [label, url, method, body] of [
    ['create item', `${home}/inventory`, 'POST', item],
    ['edit absent item', `${home}/inventory/${absentItem}`, 'PATCH', { ...item, version: 1 }],
    ['delete absent item', `${home}/inventory/${absentItem}`, 'DELETE', undefined],
    ['consume absent item', `${home}/inventory/${absentItem}/consume`, 'POST', { amount: 1, idempotencyKey: randomUUID() }],
  ]) {
    await check(`API ${authLabel} ${label}`, url, { method, body, headers }, [401]);
  }
}
// Data API anonymous denial establishes table grants, not authenticated RLS.
for (const [table, column] of [
  ['households', 'id'],
  ['household_members', 'household_id'],
  ['inventory_items', 'household_id'],
  ['inventory_events', 'household_id'],
]) {
  await check(`Supabase anonymous SELECT ${table}`,
    `${supabase}/rest/v1/${table}?select=*&${column}=eq.${householdId}&limit=1`,
    { headers: { apikey: key } }, [401, 403], '42501');
}
console.log('Scope: anonymous/invalid-session denial only. Authenticated non-member tests remain required.');
process.exitCode = failed ? 1 : 0;
