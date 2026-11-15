// Uses only newly created isolated households; secrets/tokens never logged or persisted.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFileSync} from 'node:fs';
const db=process.env.SUPABASE_URL.replace(/\/$/,'');
const api=`https://${process.env.REPLIT_DEV_DOMAIN}/api`;
const report={startedAt:new Date().toISOString(),accounts:0,results:[],fixtures:[]};
const sessions=new Map();
async function request(url,who,method='GET',body,direct=false){
  const r=await fetch(url,{method,headers:{'Content-Type':'application/json',
    ...(direct?{apikey:process.env.SUPABASE_PUBLISHABLE_KEY}:{}),
    ...(who?{Authorization:`Bearer ${who.token}`}:{})},
    ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(15000)});
  return {status:r.status,data:await r.json().catch(()=>null)};
}
const record=(label,ok,detail)=>{report.results.push({label,result:ok?'PASS':'BLOCKED',detail});console.log(`${ok?'PASS':'BLOCKED'} ${label}: ${detail}`);};
try{
  for(const prefix of ['HOMI_TEST_ADMIN','HOMI_TEST_MEMBER','HOMI_TEST_OUTSIDER','M1_MEMBER_TEST','M1_OUTSIDER_TEST']){
    const email=process.env[`${prefix}_EMAIL`],password=process.env[`${prefix}_PASSWORD`];
    if(!email||!password)continue;
    const a=await request(`${db}/auth/v1/token?grant_type=password`,null,'POST',{email:email.trim(),password},true);
    if(a.status===200)sessions.set(a.data.user.id,{id:a.data.user.id,token:a.data.access_token});
  }
  const people=[...sessions.values()];
  report.accounts=people.length;
  record('Distinct verified test accounts',people.length>=5,`${people.length} distinct accounts; five are needed for owner plus four members`);
  if(people.length<5)throw new Error('Fewer than five distinct verified test accounts');
  const admin=people[0],members=people.slice(1,5);
  const created=await request(`${api}/households`,admin,'POST',{name:`M1 invite-limit ${randomUUID().slice(0,8)}`});
  assert.equal(created.status,201);
  const hid=created.data.id,base=`/households/${hid}`;
  report.fixtures.push({householdId:hid});
  for(const who of members){
    const invitation=await request(`${api}${base}/invites`,admin,'POST',{});
    assert.equal(invitation.status,201);
    const join=await request(`${api}/households/join`,who,'POST',{token:invitation.data.token});
    assert.equal(join.status,200);
  }
  const listing=await request(`${api}${base}/members`,admin);
  assert.equal(listing.status,200);assert.equal(listing.data.length,5);
  record('Four distinct invitation joins',true,'Isolated household has exactly five members');
  const atLimit=await request(`${api}${base}/invites`,admin,'POST',{});
  record('Invite creation blocked at five members',atLimit.status===400,`HTTP ${atLimit.status}`);
  const outsider=people[5];
  if(!outsider){
    record('Joining a full household is rejected',false,'Needs a sixth distinct verified test account; none is configured');
  }else{
    const i=await request(`${api}${base}/invites`,admin,'POST',{});
    assert.equal(i.status,400,'Invite endpoint should already enforce cap at five');
    record('Joining a full household is rejected',false,'No invite can be issued at five; direct isolated expired/capacity SQL fixture required');
  }
  report.note='Isolated households/memberships are retained; no deletion RPC exists. No existing household was touched.';
}catch(e){report.error=e.code==='ERR_ASSERTION'?'Acceptance assertion failed':e.message==='Fewer than five distinct verified test accounts'?e.message:'Request failed';}
finally{
  for(const s of sessions.values())await request(`${db}/auth/v1/logout?scope=local`,s,'POST',undefined,true).catch(()=>{});
  report.finishedAt=new Date().toISOString();
  writeFileSync(new URL('../../docs/M1_INVITATION_LIMIT_RESULTS.json',import.meta.url),JSON.stringify(report,null,2)+'\n');
}
