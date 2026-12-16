import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { googleEnabled, googleHandler, readMember } from '../src/features/google-auth.js';
import { pageShell } from '../src/page-shell.js';
import { readFileSync } from 'node:fs';

const origin = 'https://jobs.example.org';
const env = { ORBIS_PILOT_ORIGIN:origin, ORBIS_GOOGLE_CLIENT_ID:'123-example.apps.googleusercontent.com',
  ORBIS_MEMBER_SESSION_KEY:randomBytes(32).toString('hex') };
const { publicKey, privateKey } = generateKeyPairSync('rsa', {modulusLength:2048});
const key = {...publicKey.export({format:'jwk'}), kid:'local', use:'sig', alg:'RS256'};
const handler = googleHandler(async url=>{
  assert.equal(url,'https://www.googleapis.com/oauth2/v3/certs');
  return Response.json({keys:[key]});
});
function makeRequest(action, cookie = '', body = {}, source = origin) {
  return new Request(origin+'/api/google.'+action,{
    headers:{'Content-Type':'application/json', Origin:source, cookie},
    ...(action==='me'?{}:{method:'POST',body:JSON.stringify(body)}),
  });
}
const send = (action,...args)=>handler(makeRequest(action,...args),env,action);
function credential(nonce,changes={},header={}) {
  const encode = value=>Buffer.from(JSON.stringify(value)).toString('base64url');
  const seconds = Math.floor(Date.now()/1000);
  const payload = {nonce,sub:'member-1',name:'테스트',email:'user@example.com',email_verified:true,iss:'https://accounts.google.com',
    aud:env.ORBIS_GOOGLE_CLIENT_ID,iat:seconds,exp:seconds+3600,...changes};
  const token = encode({alg:'RS256',kid:'local',...header})+'.'+encode(payload);
  return token+'.'+sign('RSA-SHA256',Buffer.from(token),privateKey).toString('base64url');
}
async function begin() {
  const response = await send('start');
  const {data} = await response.json();
  return {nonce:data.nonce,cookie:response.headers.get('set-cookie').split(';')[0]};
}

test('Google integration is opt-in and cannot change pilot role navigation', async()=>{
  assert.equal(googleEnabled({}),false);
  assert.equal(googleEnabled(env),true);
  assert.equal((await handler(makeRequest('start'),{},'start')).status,404);
  const html = readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
  const config = { pilot:true, hasSession:false, subscriptions:true,google:true };
  assert.match(pageShell(html,'/jobs',config), /href="\/login">로그인/);
  assert.match(pageShell(html,'/login',{...config,member:true}), /href="\/login" aria-current="page">내 계정/);
  assert.doesNotMatch(pageShell(html,'/jobs',{...config,hasSession:true}), />로그인<|>내 계정</);
});

test('Google sign-in issues a private authenticated cookie, with expiration and logout', async()=>{
  const {nonce,cookie} = await begin();
  const response = await send('verify',cookie,{credential:credential(nonce)});
  assert.equal(response.status,200);
  const cookies = response.headers.getSetCookie();
  assert.equal(cookies.length,2);
  assert.match(cookies[0],/Max-Age=0/);
  assert.match(cookies[1],/^__Host-orbis-member=.*Path=\/; Max-Age=604800; Secure; HttpOnly; SameSite=Lax/);
  assert.doesNotMatch(cookies[1],/user@example/);
  const auth = cookies[1].split(';')[0];
  const req = makeRequest('me', auth);
  assert.equal(readMember(req,env).sub,'member-1');
  assert.equal(readMember(req,env,Date.now()+7*86400*1000+1),null);
  assert.equal(readMember(makeRequest('me',auth+'XX'),env),null);
  assert.equal(readMember(makeRequest('me',auth.replace('orbis-member','orbis')),env),null);
  assert.deepEqual(await (await send('me',auth)).json(),{data:{name:'테스트',email:'user@example.com'}});
  assert.match((await send('logout',auth)).headers.get('set-cookie'),/__Host-orbis-member=; Path=\/; Max-Age=0/);
});

test('rejects forged identities, mismatched login attempts and cross-site requests', async()=>{
  const {nonce,cookie} = await begin();
  for (const changes of [{nonce:'different'},{iss:'another'},{email_verified:false},{aud:'other'},{azp:'other'},{sub:''},{exp:1},{iat:1}]) {
    assert.equal((await send('verify',cookie,{credential:credential(nonce,changes)})).status,401);
  }
  for(const token of [credential(nonce)+'xyz',credential(nonce,{}, {alg:'none'}),credential(nonce,{}, {kid:'other'}),'x'.repeat(8200)]) {
    assert.equal((await send('verify',cookie,{credential:token})).status,401);
  }
  assert.equal((await send('verify','',{credential:credential(nonce)})).status,401);
  for (const op of ['start','verify','logout']) assert.equal((await send(op,cookie,{},'https://elsewhere.example')).status,403);
});

test('같은 Google 계정의 서로 다른 세션은 Supabase 추천 한도를 공유하며 다른 계정은 분리한다',async()=>{
  const {createSupabasePilotHandler}=await import('../src/pilot-runtime.js');
  const {createHash}=await import('node:crypto');
  const {Readable}=await import('node:stream');
  const {pilotSeed}=await import('../src/core/pilot.js');
  const state=pilotSeed();
  const key=createHash('sha256').update('google:member-1').digest('hex');
  state.discovery={month:new Date(Date.now()+9*3600000).toISOString().slice(0,7),
    users:{[key]:{requests:[{ids:[]},{ids:[]}],latest:[]}}};
  const handle=createSupabasePilotHandler({...env,ORBIS_OPERATOR_KEY:'1'.repeat(64),ORBIS_SCHEDULER_SECRET:'2'.repeat(64),
    SUPABASE_URL:'https://store.example.org',SUPABASE_SECRET_KEY:'sb_secret_mock'},async url=>{
    assert.ok(url.endsWith('/orbis_read_state'));
    return Response.json({state,generation:'1'});
  });
  async function count(sub){
    const {nonce,cookie}=await begin();
    const login=await send('verify',cookie,{credential:credential(nonce,{sub})});
    const session=login.headers.getSetCookie()[1].split(';')[0];
    const req=Object.assign(Readable.from([Buffer.from('{}')]),{url:'/api/discovery.status',method:'POST',
      headers:{host:new URL(origin).host,origin,cookie:session,'content-type':'application/json'}});
    let result;
    await handle(req,{writeHead(status){assert.equal(status,200);},end(body){result=JSON.parse(body).data;}});
    return result.remaining;
  }
  assert.equal(await count('member-1'),1);
  assert.equal(await count('member-2'),3);
  assert.equal(await count('member-1'),1);
});
