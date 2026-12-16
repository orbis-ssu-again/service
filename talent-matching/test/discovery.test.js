import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { discover } from '../src/features/discovery.js';
import { signals } from '../public/features/signals.js';
import { createServer } from '../src/server.js';
import { pilotSeed } from '../src/core/pilot.js';
import { createService } from '../src/core/service.js';

function setup() {
  let time=Date.parse('2026-12-31T14:59:59Z');
  const id=randomUUID(), token='c'.repeat(64), code=id+'.'+token;
  const record={mode:'live',manageHash:createHash('sha256').update(token).digest('hex'),payments:[{id:1}],paidUntil:time+2000};
  let state={pilot:{billing:{[id]:record}}};
  const jobs=Array.from({length:9},(_,i)=>({id:'j'+i,company:'회사'+Math.floor(i/2),title:'Backend Engineer '+i,
    url:'https://example.com/jobs/'+i,years:[1,null],region:'서울',skills:['Python','SQL'],checked:new Date(time).toISOString()}));
  jobs.push({...jobs[0],id:'expired',company:'마감',deadline:new Date(time).toISOString()});
  function call(action,args={},who='guest',mode='live') {
    return discover(state,next=>{state=next;},action,{query:'서울에서 파이썬 쓰는 백엔드 팀',requestId:randomUUID(),...args},who,mode,time,jobs);
  }
  return {call,record,code,jobs,advance:ms=>time+=ms,saved:()=>JSON.stringify(state.discovery)};
}

test('미리보기 5건만 전송하고 관리 코드, 결제 이력, 환경과 만료일을 검증한다',()=>{
  const {call,record,code,advance}=setup();
  const feed=call('feed',{paid:true,limit:99});
  assert.equal(feed.total,9);
  assert.equal(feed.jobs.length,5);
  assert.equal(new Set(feed.jobs.map(j=>j.company)).size,5);
  assert.equal(call('feed',{code},'guest','test').paid,false);
  assert.equal(call('feed',{code:code.slice(0,-1)+'d'}).paid,false);
  record.payments=[];
  assert.equal(call('feed',{code}).paid,false);
  record.payments=[{id:1}];record.cancelledAt=Date.now();
  assert.equal(call('feed',{code}).jobs.length,9);
  advance(2000);
  assert.equal(call('feed',{code}).paid,false);
});

test('추천 한 곳만 공개하고 중복 요청을 차감하지 않으며 결제 후 최근 세 곳을 모두 연다',()=>{
  const {call,saved,code}=setup();
  const requestId=randomUUID();
  const result=call('match',{requestId,profile:signals('Python Developer 2 years of experience')});
  assert.equal(result.remaining,2);
  assert.equal(result.results.length,1);
  assert.equal(result.locked,2);
  assert.doesNotMatch(JSON.stringify(result),/회사1|회사2|jobs\/[2345]/);
  assert.doesNotMatch(saved(),/서울|Python|Developer|guest/);
  assert.deepEqual(call('match',{requestId,query:'SQL'}),call('status'));
  const unlocked=call('status',{code});
  assert.equal(new Set(unlocked.results.map(row=>row.job.company)).size,3);
  for (let i=0;i<6;i++) assert.equal(call('match',{code}).results.length,3);
  assert.equal(call('status').remaining,2);
});

test('결과 없는 조건, 링크 단독 입력은 무료 횟수 유지, 월 3회 제한과 한국 시간 월초 초기화',()=>{
  const {call,advance}=setup();
  assert.throws(()=>call('match',{query:'https://linkedin.com/in/python-developer'}),{status:422});
  for(const query of ['신입 백엔드','부산에서 파이썬','서울에서 원격','서울 제외 백엔드']) assert.equal(call('match',{query}).remaining,3);
  for(let i=2;i>=0;i--) assert.equal(call('match').remaining,i);
  assert.throws(()=>call('match',{paid:true}),{status:429,code:'MONTHLY_LIMIT'});
  assert.equal(call('status',{},'guest2').remaining,3);
  advance(1000);
  assert.equal(call('status').month,'2027-01');
  assert.equal(call('status').remaining,3);
  assert.equal(call('status').results.length,0);
});

test('LinkedIn에서 기술과 경력을 추출하고 프로필만으로 추천한다',()=>{
  const {call,jobs}=setup();
  assert.equal(signals('Backend   Engineer   3   years   of   experience').years,'3');
  const profile=signals('이름 Backend Engineer, 경력 4년, TypeScript, Python, Django');
  assert.deepEqual(profile,{roles:['백엔드'],years:'4',skills:['Python','TypeScript']});
  jobs[0].title='Physical Design Engineer - Backend';
  jobs[1].title='Software Engineer, Compiler (Front-end)';
  jobs[2].years=[6,null];
  jobs[3].skills=['C++'];
  const choice=call('match',{query:'',profile});
  assert.ok(choice.results[0].reasons.includes('백엔드'));
  assert.ok(choice.results[0].matches.includes('Python'));
  assert.equal(call('match',{query:'Python 백엔드',profile}).results[0].job.company,'회사2');
});

test('서버에서 익명 쿠키와 운영자 권한을 검사하고 전체 공고 파일을 공개하지 않는다',async t=>{
  const service=createService({initial:pilotSeed()});
  assert.throws(()=>service.run('outreach.catalog',{id:'c',role:'candidate'},{}),{status:403});
  assert.ok(service.run('outreach.catalog',{id:'ops',role:'operator'},{}).length>5);
  const server=createServer({});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const origin='http://127.0.0.1:'+server.address().port;
  const post=(action,cookie='')=>fetch(origin+'/api/discovery.'+action,{method:'POST',headers:{'Content-Type':'application/json',cookie},body:'{}'});
  assert.equal((await fetch(origin+'/features/openings.js')).status,404);
  assert.equal((await post('match')).status,401);
  const res=await post('status');
  const header=res.headers.get('set-cookie');
  assert.match(header,/HttpOnly/);
  assert.equal((await res.json()).data.remaining,3);
  assert.equal((await post('match',header.split(';')[0])).status,422);
});
