// Live development acceptance probes. Credentials and invitation tokens never logged.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
const api = `https://${process.env.REPLIT_DEV_DOMAIN}/api`;
const db = process.env.SUPABASE_URL?.replace(/\/$/, '');
const key = process.env.SUPABASE_PUBLISHABLE_KEY;
const report = { testedAt: new Date().toISOString(), results: [] };
const concurrencyOnly = process.argv.includes('--concurrency-only');
const directConflict = process.argv.includes('--direct-conflict');
const sessions = [], fixtures = new Set();
let admin, member, outsider, base, home, baseline, membership;
const record = (label, result, detail) => {
  report.results.push({ label, result, detail });
  console.log(`${result} ${label}: ${detail}`);
};
async function req(url, who, method = 'GET', body, direct = false) {
  const r = await fetch(url, { method, headers: {
    'Content-Type': 'application/json', ...(direct ? { apikey: key, Prefer: 'return=representation' } : {}),
    ...(who ? { Authorization: `Bearer ${who.token}` } : {}),
  }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(concurrencyOnly ? 60000 : 20000) });
  return { status: r.status, data: await r.json().catch(() => null) };
}
const app = (path, who = member, method, body) => req(api + path, who, method, body);
const rest = (path, who = member, method, body) => req(`${db}/rest/v1/${path}`, who, method, body, true);
const status = (r, expected) => assert.equal(r.status, expected, `Expected HTTP ${expected}; got ${r.status}`);
const canon = rows => [...rows].sort((a,b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
async function test(label, fn) {
  if (concurrencyOnly && !['Concurrent edits cannot silently overwrite', 'Fixture deletion preserves related data'].includes(label)) return;
  try { record(label, 'PASS', await fn()); }
  catch (e) { record(label, 'FAIL', e.code === 'ERR_ASSERTION' ? e.message.split('\n')[0] : 'Request failed; confidential response omitted'); }
}
try {
  for (const role of ['ADMIN', 'MEMBER', 'OUTSIDER']) {
    const prefix = `HOMI_TEST_${role}`;
    assert.ok(process.env[`${prefix}_EMAIL`] && process.env[`${prefix}_PASSWORD`], 'Test credentials missing');
    const r = await req(`${db}/auth/v1/token?grant_type=password`, null, 'POST',
      { email: process.env[`${prefix}_EMAIL`].trim(), password: process.env[`${prefix}_PASSWORD`] }, true);
    status(r, 200);
    sessions.push({ token: r.data.access_token, id: r.data.user.id });
  }
  [admin, member, outsider] = sessions;
  assert.equal(new Set(sessions.map(s => s.id)).size, 3, 'Three distinct test accounts required');
  const homes = await app('/households', admin); status(homes,200);
  home = homes.data.find(h => h.name === 'The Kensington Crib');
  assert.ok(home, 'Admin target household missing');
  base = `/households/${home.id}`;
  const m = await app(`${base}/members`, admin); status(m,200); membership = m.data;
  assert.equal(membership.find(m => m.userId === admin.id)?.role, 'admin', 'Admin role not established');
  assert.equal(membership.find(m => m.userId === member.id)?.role, 'member', 'Non-admin member role not established');
  assert.ok(!membership.some(m => m.userId === outsider.id), 'Outsider is a household member');
  record('Test principals', 'PASS', `Admin, non-admin member and outsider verified; household has ${membership.length} members`);
  for (const [label, who] of [['Member',member],['Outsider',outsider]]) {
    await test(`${label} invitation creation denied`, async () => {
      status(await app(`${base}/invites`,who,'POST',{}),403);
      const r = await rest('rpc/homi_create_invite',who,'POST',{p_household_id:home.id});
      status(r,403); assert.equal(r.data.code,'42501');
      return 'API and direct RPC HTTP 403';
    });
    for (const [method, body] of [
      ['POST',{household_id:home.id,user_id:who.id,role:'admin'}],
      ['PATCH',{role:'admin'}], ['DELETE',undefined],
    ]) await test(`${label} membership ${method} denied`,async () => {
      const r = await rest(`household_members?household_id=eq.${home.id}&user_id=eq.${who.id}`,who,method,body);
      status(r,403); assert.equal(r.data.code,'42501'); return 'HTTP 403; PostgreSQL 42501';
    });
  }
  record('Invite redemption, expiry and capacity', 'BLOCKED',
    'Only three accounts available; no privileged fixture access or known expired/redeemed token. No real memberships or invitations changed.');
  const b = await app(`${base}/inventory`); status(b,200); baseline=b.data;
  const input = { name:`M1 integrity probe ${randomUUID().slice(0,8)}`, category:'Other',quantity:12,unit:'units',lowThreshold:2,runningLow:false };
  const c = await app(`${base}/inventory`,member,'POST',input); status(c,201);
  fixtures.add(c.data.id);
  const id = c.data.id, path = `${base}/inventory/${id}`;
  for (const change of [{quantity:-1},{quantity:100001},{quantity:0.0001},{quantity:null},{quantity:'3'},
    {name:' '},{category:'invalid'},{unit:''},{lowThreshold:-1}]) {
    await test(`Reject malformed update ${Object.keys(change)[0]}=${JSON.stringify(Object.values(change)[0])}`,async () => {
      status(await app(path,member,'PATCH',{...input,...change,version:c.data.version}),400); return 'HTTP 400';
    });
  }
  for (const amount of [-1,0,13,0.0001,null,'1']) await test(`Reject invalid consumption ${JSON.stringify(amount)}`,async () => {
    status(await app(`${path}/consume`,member,'POST',{amount,idempotencyKey:randomUUID()}),400); return 'HTTP 400';
  });
  await test('Concurrent edits cannot silently overwrite',async () => {
    const results=await Promise.all([7,9].map(quantity => directConflict
      ? rest('rpc/homi_update_item', member, 'POST', {
        p_household_id:home.id,p_item_id:id,p_name:input.name,p_category:input.category,
        p_quantity:quantity,p_unit:input.unit,p_low_threshold:input.lowThreshold,
        p_running_low:false,p_version:c.data.version,
      })
      : app(path,member,'PATCH',{...input,quantity,version:c.data.version})));
    assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
    const success=results.find(r=>r.status===200).data;
    const fresh=await app(`${base}/inventory`); status(fresh,200);
    assert.equal(fresh.data.find(i=>i.id===id).quantity,success.quantity);
    assert.equal(fresh.data.find(i=>i.id===id).version,success.version);
    return 'One HTTP 200, one HTTP 409; fresh read matches winner';
  });
  const fresh = await app(`${base}/inventory`); status(fresh,200);
  const beforeConsume = fresh.data.find(i=>i.id===id);
  const requestKey=randomUUID();
  await test('Concurrent consumption retries are idempotent',async () => {
    const body={amount:1,idempotencyKey:requestKey};
    const results=await Promise.all([1,2,3].map(()=>app(`${path}/consume`,member,'POST',body)));
    for(const r of results) {status(r,200);assert.equal(r.data.quantity,beforeConsume.quantity-1);}
    const retry=await app(`${path}/consume`,member,'POST',body);status(retry,200);
    assert.deepEqual(retry.data,results[0].data);
    const history=await rest(`inventory_events?item_id=eq.${id}&idempotency_key=eq.${requestKey}`);
    status(history,200);assert.equal(history.data.length,1);assert.equal(Number(history.data[0].delta),-1);
    assert.equal(history.data[0].actor_id,member.id);
    return 'Three simultaneous calls and one retry: one decrement and one correctly attributed event';
  });
  await test('Retry key cannot change payload',async () => {
    status(await app(`${path}/consume`,member,'POST',{amount:2,idempotencyKey:requestKey}),400);
    return 'HTTP 400';
  });
  await test('Concurrent consumes cannot make stock negative',async () => {
    const r=await app(`${base}/inventory`);status(r,200);const quantity=r.data.find(i=>i.id===id).quantity;
    const results=await Promise.all([1,2].map(()=>app(`${path}/consume`,member,'POST',{amount:quantity,idempotencyKey:randomUUID()})));
    assert.deepEqual(results.map(r=>r.status).sort(),[200,400]);
    return 'One consumes remaining stock; second HTTP 400';
  });
  await test('Fresh reads and complete audit reconcile',async () => {
    const a=await app(`${base}/inventory`), b=await app(`${base}/inventory`,admin);
    status(a,200);status(b,200);
    assert.deepEqual(a.data.find(i=>i.id===id),b.data.find(i=>i.id===id));
    assert.equal(a.data.find(i=>i.id===id).quantity,0);
    const h=await rest(`inventory_events?item_id=eq.${id}`);status(h,200);
    assert.equal(h.data.length,4);
    assert.equal(h.data.reduce((s,e)=>s+Number(e.delta),0),0);
    assert.ok(h.data.every(e=>e.actor_id===member.id && e.item_name===input.name));
    return 'Independent authenticated fresh reads agree at zero; four events sum to zero and match actor/item';
  });
  record('Create retries', 'GAP', 'Create endpoint has no idempotency key. Consumption is protected; duplicate create delivery is not guaranteed safe. Not exercised to avoid unnecessary duplicate records.');
} catch(e) {
  record('Run prerequisite', 'BLOCKED',e.code==='ERR_ASSERTION'?e.message.split('\n')[0]:'Network/configuration failure; confidential details omitted');
} finally {
  if(base && member) {
    for(const id of fixtures) await test('Fixture deletion preserves related data',async () => {
      status(await app(`${base}/inventory/${id}`,member,'DELETE'),204);
      const h=await rest(`inventory_events?item_id=eq.${id}`);status(h,200);
      assert.equal(h.data.filter(e=>e.event_type==='deleted').length,1);
      const items=await app(`${base}/inventory`);status(items,200);
      assert.deepEqual(canon(items.data),canon(baseline));
      const m=await app(`${base}/members`);status(m,200);assert.deepEqual(canon(m.data),canon(membership));
      return 'Fixture removed; history retained; original inventory and membership unchanged';
    });
  }
  for(const s of sessions) await req(`${db}/auth/v1/logout?scope=local`,s,'POST',undefined,true).catch(()=>{});
  writeFileSync(new URL(directConflict ? '../../docs/M1_DIRECT_CONFLICT_RESULTS.json' : concurrencyOnly ? '../../docs/M1_CONCURRENCY_RESULTS.json' : '../../docs/M1_INTEGRITY_RESULTS.json',import.meta.url),JSON.stringify(report,null,2)+'\n');
  if (report.results.some(r => ['FAIL', 'BLOCKED', 'GAP'].includes(r.result))) process.exitCode = 1;
}
