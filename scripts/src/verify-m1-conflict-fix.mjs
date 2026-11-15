import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
const previous=JSON.parse(readFileSync(new URL('../../docs/M1_ISOLATED_REPRO_RESULTS.json',import.meta.url),'utf8'));
const home=previous.household;
assert.equal(home,'4bcffe94-0efd-4fe4-af19-54b6a02b582a','Only the recorded isolated fixture is allowed');
const api=`https://${process.env.REPLIT_DEV_DOMAIN}/api`;
const db=process.env.SUPABASE_URL.replace(/\/$/,'');
const sessions=[], report={startedAt:new Date().toISOString(),requests:[],passed:false};
let fixture;
async function req(label,url,who,method='GET',body,direct=false){
  const start=Date.now();
  const r=await fetch(url,{method,headers:{'Content-Type':'application/json',
    ...(direct?{apikey:process.env.SUPABASE_PUBLISHABLE_KEY}:{}),
    ...(who?{Authorization:`Bearer ${who.token}`}:{})},
    ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});
  const data=await r.json().catch(()=>null);
  const entry={label,status:r.status,elapsedMs:Date.now()-start,code:typeof data?.code==='string'?data.code:null};
  report.requests.push(entry);console.log(JSON.stringify(entry));
  return {status:r.status,data};
}
const base=`/households/${home}`;
const app=(label,path,who,method,body)=>req(label,api+path,who,method,body);
try{
  for(const role of ['ADMIN','MEMBER']){
    const r=await req(`Sign-in ${role}`,`${db}/auth/v1/token?grant_type=password`,null,'POST',{
      email:process.env[`HOMI_TEST_${role}_EMAIL`],password:process.env[`HOMI_TEST_${role}_PASSWORD`]},true);
    assert.equal(r.status,200);sessions.push({id:r.data.user.id,token:r.data.access_token});
  }
  const [admin,member]=sessions;
  const input={name:`M1 conflict verification ${randomUUID().slice(0,8)}`,category:'Other',quantity:12,unit:'units',lowThreshold:2,runningLow:false};
  const c=await app('Create isolated fixture',`${base}/inventory`,admin,'POST',input);
  assert.equal(c.status,201);fixture=c.data;
  let current=fixture;
  for(let round=0;round<3;round++){
    const version=current.version;
    const results=await Promise.all([admin,member].map((who,i)=>app(`Race ${round+1} writer ${i+1}`,`${base}/inventory/${fixture.id}`,who,'PATCH',{
      ...input,quantity:10-round*2-i,version})));
    assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
    const winner=results.find(r=>r.status===200).data;
    assert.equal(winner.version,version+1);
    const fresh=await app('Fresh member read',`${base}/inventory`,member);
    assert.equal(fresh.status,200);current=fresh.data.find(i=>i.id===fixture.id);
    assert.deepEqual(current,winner);
    const direct=await req('Direct stale RPC',`${db}/rest/v1/rpc/homi_update_item`,admin,'POST',{
      p_household_id:home,p_item_id:fixture.id,p_name:input.name,p_category:input.category,
      p_quantity:99,p_unit:input.unit,p_low_threshold:2,p_running_low:false,p_version:version},true);
    assert.equal(direct.status,409);assert.equal(direct.data.code,'PT409');
  }
  const h=await req('Audit read',`${db}/rest/v1/inventory_events?select=event_type,delta,actor_id&item_id=eq.${fixture.id}`,sessions[0],'GET',undefined,true);
  assert.equal(h.status,200);assert.equal(h.data.length,4);
  assert.equal(h.data.filter(e=>e.event_type==='updated').length,3);
  assert.equal(h.data.reduce((s,e)=>s+Number(e.delta),0),current.quantity);
  assert.ok(h.data.every(e=>sessions.some(s=>s.id===e.actor_id)));
  report.summary='Three two-account races: exactly one update per version; every losing edit and direct stale RPC returned 409. Four audit events reconciled.';
  report.passed=true;
}catch(e){
  report.error=e.code==='ERR_ASSERTION'?'Acceptance assertion failed':e.name==='TimeoutError'?'Request timed out':'Request failed';
  process.exitCode=1;
}finally{
  if(fixture){
    try{const r=await app('Delete isolated fixture',`${base}/inventory/${fixture.id}`,sessions[0],'DELETE');assert.equal(r.status,204);}
    catch{report.passed=false;report.cleanupError=true;process.exitCode=1;}
  }
  for(const s of sessions)await req('Local logout',`${db}/auth/v1/logout?scope=local`,s,'POST',undefined,true).catch(()=>{});
  report.finishedAt=new Date().toISOString();
  writeFileSync(new URL('../../docs/M1_CONFLICT_FIX_RESULTS.json',import.meta.url),JSON.stringify(report,null,2)+'\n');
  console.log(report.passed?'PASS conflict acceptance':'FAIL conflict acceptance');
}
