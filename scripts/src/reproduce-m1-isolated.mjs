// No existing household is queried or mutated. Never log credentials/tokens.
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const root=process.env.SUPABASE_URL?.replace(/\/$/,'');
const key=process.env.SUPABASE_PUBLISHABLE_KEY;
const api=`https://${process.env.REPLIT_DEV_DOMAIN}/api`;
const report={startedAt:new Date().toISOString(),household:null,requests:[],results:[]};
const sessions=[], items=new Set();
let home;
async function request(label,url,who,method='GET',body,direct=false,timeout=15000){
  const started=Date.now();
  try{
    const r=await fetch(url,{method,headers:{'Content-Type':'application/json',
      ...(direct?{apikey:key}:{}),...(who?{Authorization:`Bearer ${who.token}`}:{})},
      ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(timeout)});
    const data=await r.json().catch(()=>null);
    const entry={label,at:new Date(started).toISOString(),elapsedMs:Date.now()-started,
      status:r.status,code:typeof data?.code==='string'?data.code:null,
      requestId:r.headers.get('sb-request-id')};
    report.requests.push(entry); console.log(JSON.stringify(entry));
    return {status:r.status,data};
  }catch(e){
    const entry={label,at:new Date(started).toISOString(),elapsedMs:Date.now()-started,
      error:e.name==='TimeoutError'?'TimeoutError':'NetworkError'};
    report.requests.push(entry);console.log(JSON.stringify(entry));return {status:0,data:null};
  }
}
const app=(label,path,who,method,body)=>request(label,api+path,who,method,body);
const rpc=(label,name,who,body)=>request(label,`${root}/rest/v1/rpc/${name}`,who,'POST',body,true);
const result=(label,passed)=>{report.results.push({label,result:passed?'PASS':'FAIL'});};
try{
  for(const role of ['ADMIN','MEMBER','OUTSIDER']){
    const prefix=`HOMI_TEST_${role}`;
    const r=await request(`Sign-in ${role}`,`${root}/auth/v1/token?grant_type=password`,null,'POST',
      {email:process.env[`${prefix}_EMAIL`],password:process.env[`${prefix}_PASSWORD`]},true);
    assert.equal(r.status,200);sessions.push({token:r.data.access_token,id:r.data.user.id});
  }
  assert.equal(new Set(sessions.map(s=>s.id)).size,3);
  const [admin,member,outsider]=sessions;
  const created=await app('Create isolated household','/households',admin,'POST',{name:`M1 isolated ${randomUUID().slice(0,8)}`});
  assert.equal(created.status,201);home=created.data.id;report.household=home;
  const base=`/households/${home}`;
  const invite=await app('Admin invitation issuance',`${base}/invites`,admin,'POST',{});
  assert.equal(invite.status,201);
  const join=await app('Isolated invitation redemption','/households/join',member,'POST',{token:invite.data.token});
  result('Isolated invitation redemption',join.status===200);
  const replay=await app('Redeemed invitation replay by third account','/households/join',outsider,'POST',{token:invite.data.token});
  result('Redeemed invitation rejected',replay.status===400);
  const input={name:`M1 disposable ${randomUUID().slice(0,8)}`,category:'Other',quantity:12,unit:'units',lowThreshold:2,runningLow:false};
  const c=await app('Fixture create',`${base}/inventory`,admin,'POST',input);
  assert.equal(c.status,201);items.add(c.data.id);
  const duplicate=await app('Repeat identical create',`${base}/inventory`,admin,'POST',input);
  if(duplicate.status===201) items.add(duplicate.data.id);
  result('Repeated creation does not duplicate item',duplicate.status===201&&duplicate.data.id===c.data.id);
  const path=`${base}/inventory/${c.data.id}`;
  await Promise.all([7,9].map(quantity=>app(`Concurrent edit ${quantity}`,path,admin,'PATCH',{...input,quantity,version:c.data.version})));
  const fresh=await app('Read after concurrent edits',`${base}/inventory`,admin);
  assert.equal(fresh.status,200);
  const current=fresh.data.find(i=>i.id===c.data.id);
  report.fixtureState={quantity:current.quantity,version:current.version};
  const direct=await rpc('Sequential stale edit direct RPC','homi_update_item',admin,{
    p_household_id:home,p_item_id:c.data.id,p_name:input.name,p_category:input.category,
    p_quantity:5,p_unit:input.unit,p_low_threshold:2,p_running_low:false,p_version:c.data.version,
  });
  result('Stale version returns promptly',direct.status===409);
  const h=await request('Fixture audit read',`${root}/rest/v1/inventory_events?select=event_type,delta&item_id=eq.${c.data.id}`,admin,'GET',undefined,true);
  report.fixtureEvents=h.status===200?h.data:null;
}catch(e){
  report.stopped=e.code==='ERR_ASSERTION'?'Prerequisite assertion failed':'Unexpected failure';
}finally{
  if(home&&sessions[0])for(const id of items){
    const r=await app('Remove disposable item',`/households/${home}/inventory/${id}`,sessions[0],'DELETE');
    result('Disposable item removed',r.status===204);
  }
  for(const s of sessions)await request('Local test sign-out',`${root}/auth/v1/logout?scope=local`,s,'POST',undefined,true);
  report.finishedAt=new Date().toISOString();
  report.cleanup='Isolated household, test memberships and audit history retained; no deletion endpoint exists. Existing households never targeted.';
  writeFileSync(new URL('../../docs/M1_ISOLATED_REPRO_RESULTS.json',import.meta.url),JSON.stringify(report,null,2)+'\n');
}
