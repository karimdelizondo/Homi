import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
const home='4bcffe94-0efd-4fe4-af19-54b6a02b582a'; // Recorded isolated test household only.
const api=`https://${process.env.REPLIT_DEV_DOMAIN}/api/households/${home}/inventory`;
const db=process.env.SUPABASE_URL.replace(/\/$/,'');
const report={startedAt:new Date().toISOString(),results:[],passed:false};
let token, itemId;
const cleanupIds=new Set();
async function request(url,method='GET',body,direct=false) {
  const r=await fetch(url,{method,headers:{'Content-Type':'application/json',
    ...(direct?{apikey:process.env.SUPABASE_PUBLISHABLE_KEY}:{}),
    ...(token?{Authorization:`Bearer ${token}`}:{})},
    ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});
  return {status:r.status,data:await r.json().catch(()=>null)};
}
function pass(label){report.results.push({label,result:'PASS'});console.log(`PASS ${label}`);}
try{
  const auth=await request(`${db}/auth/v1/token?grant_type=password`,'POST',{
    email:process.env.HOMI_TEST_ADMIN_EMAIL,password:process.env.HOMI_TEST_ADMIN_PASSWORD},true);
  assert.equal(auth.status,200);token=auth.data.access_token;
  const input={name:`M1 retry ${randomUUID().slice(0,8)}`,category:'Other',quantity:12,unit:'units',
    lowThreshold:2,runningLow:false,idempotencyKey:randomUUID()};
  const results=await Promise.all([1,2,3].map(()=>request(api,'POST',input)));
  for(const r of results)if(r.status===201&&r.data?.id){itemId=r.data.id;cleanupIds.add(itemId);}
  for(const r of results){assert.equal(r.status,201);assert.equal(r.data.id,itemId);}
  pass('Three simultaneous creates returned one item ID');
  const retry=await request(api,'POST',input);assert.equal(retry.status,201);
  assert.deepEqual(retry.data,results[0].data);pass('Later retry returned original snapshot');
  const rpc={p_household_id:home,p_name:input.name,p_category:input.category,p_quantity:12,
    p_unit:'units',p_low_threshold:2,p_running_low:false,p_idempotency_key:input.idempotencyKey};
  const direct=await request(`${db}/rest/v1/rpc/homi_create_item`,'POST',rpc,true);
  assert.equal(direct.status,200);assert.equal(direct.data.id,itemId);pass('Direct RPC shares API idempotency');
  const mismatch=await request(api,'POST',{...input,quantity:11});
  assert.equal(mismatch.status,400);pass('Changed payload rejected for used key');
  const {p_idempotency_key,...legacy}=rpc;
  assert.equal((await request(`${db}/rest/v1/rpc/homi_create_item`,'POST',legacy,true)).status,403);
  pass('Legacy unkeyed RPC denied');
  const {idempotencyKey,...unkeyed}=input;
  assert.equal((await request(api,'POST',unkeyed)).status,400);pass('API requires request key');
  const consumed=await request(`${api}/${itemId}/consume`,'POST',{amount:1,idempotencyKey:input.idempotencyKey});
  assert.equal(consumed.status,400);pass('Creation key cannot be reused for consumption');
  const events=await request(`${db}/rest/v1/inventory_events?select=event_type,delta&item_id=eq.${itemId}`,'GET',undefined,true);
  assert.equal(events.status,200);assert.deepEqual(events.data,[{event_type:'created',delta:12}]);
  const inventory=await request(api);assert.equal(inventory.status,200);
  assert.equal(inventory.data.filter(i=>i.name===input.name).length,1);
  pass('Exactly one inventory row and one creation event');
  assert.equal((await request(`${api}/${itemId}`,'DELETE')).status,204);
  cleanupIds.delete(itemId);
  const deletedId=itemId;itemId=null;
  const afterDeletionRetry=await request(api,'POST',input);
  if(afterDeletionRetry.status===201&&afterDeletionRetry.data?.id)cleanupIds.add(afterDeletionRetry.data.id);
  assert.equal(afterDeletionRetry.status,201);
  assert.equal(afterDeletionRetry.data.id,deletedId);
  const after=await request(api);assert.equal(after.status,200);
  assert.ok(!after.data.some(i=>i.id===deletedId));pass('Retry after deletion did not recreate item');
  cleanupIds.delete(deletedId);
  report.passed=true;
}catch(e){
  report.error=e.code==='ERR_ASSERTION'?'Acceptance assertion failed':'Request failed';
  process.exitCode=1;
}finally{
  for(const id of cleanupIds){const r=await request(`${api}/${id}`,'DELETE');if(![204,404].includes(r.status)){report.passed=false;report.cleanupError=true;process.exitCode=1;}}
  if(token)await request(`${db}/auth/v1/logout?scope=local`,'POST',undefined,true).catch(()=>{});
  writeFileSync(new URL('../../docs/M1_CREATION_RETRY_RESULTS.json',import.meta.url),JSON.stringify(report,null,2)+'\n');
}
