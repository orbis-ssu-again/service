import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createService } from '../src/core/service.js';
import { pilotSeed } from '../src/core/pilot.js';
import { resendMailer } from '../src/core/outbox.js';
import { openings } from '../src/catalog/openings.js';
import { recommend } from '../public/features/recommend.js';

const opening = openings.find(row=>row.skills.length && !row.years[0] && /machine learning/i.test(row.title));
const profile = { role:'AI·머신러닝', skills:opening.skills.join(', '), experience:String(opening.years[0] ?? 0) };
const time = Date.parse(opening.checked);
const args = { ...profile, email:'candidate@example.com', confirmed:true, opening:opening.id,
  reason:'공개 포트폴리오에서 채용 제안을 받고 계셔서 연락드립니다.' };
function setup(enabled) {
  const initial = pilotSeed();
  initial.pilot.emailEnabled = enabled;
  const service = createService({initial,clock:()=>time});
  const write = (name, data) => service.run(name,initial.accounts.ops,{...data,operation_id:randomUUID()});
  return {service,write};
}
test('경력 부족과 기한이 지난 공고를 제외하고 기술 일치를 계산한다',()=>{
  const jobs = [opening, {...opening,years:[10,null]}, {...opening,deadline:new Date(time-1).toISOString()}];
  const result = recommend(jobs, {...profile,experience:'0'},time);
  assert.equal(result.length,1);
  assert.ok(result[0].matches.length);
  assert.equal(recommend(jobs,profile,time+8*86400000).length,0);
});
test('운영자만 이메일 제안을 준비하며 수신 거부와 중복을 차단한다',()=>{
  const {service,write} = setup(false);
  assert.throws(()=>service.run('outreach.list',{role:'candidate'},{}),{status:403});
  assert.throws(()=>write('outreach.create',{...args,confirmed:false}),{status:422});
  const {id,status} = write('outreach.create',args);
  assert.equal(status,'manual');
  assert.equal(service.leaseNotification(),null);
  assert.throws(()=>write('outreach.create',args),{status:409});
  write('outreach.update',{id,action:'sent'});
  write('outreach.update',{id,action:'suppress'});
  assert.throws(()=>write('outreach.create',args),/수신 거부/);
  assert.equal(service.run('outreach.list',service.actor('ops'),{})[0].email,undefined);
});
test('메일 제공자에게 검토한 공고와 단일 수신자만 보내고 같은 건은 다시 꺼내지 않는다',async()=>{
  const {service,write} = setup(true);
  const {id} = write('outreach.create',args);
  const lease = service.leaseNotification();
  assert.equal(lease.job.id,id);
  const send = resendMailer({request:async (url,options)=>{
    const data = JSON.parse(options.body);
    assert.deepEqual(data.to,[args.email]);
    assert.ok(data.text.includes(opening.url));
    assert.equal(options.headers['Idempotency-Key'],'orbis/'+id);
    return new Response('{}');
  }});
  const status = await send({id,email:lease.email,message:lease.job.message});
  assert.equal(status,'accepted');
  service.finishNotification(id,status);
  assert.equal(service.leaseNotification(),null);
});

import { accessHash } from '../src/core/pilot.js';
import { suggestReason, outreachTool, sender } from '../src/features/outreach-tools.js';

test('Sol xhigh에는 검증된 공고와 기술만 보내며 다른 모델로 대체하지 않는다',async()=>{
  const result = await suggestReason({...args,skills:'private, '+args.skills},'fake',async(url,options)=>{
    assert.equal(url,'https://api.openai.com/v1/responses');
    const body=JSON.parse(options.body);
    assert.equal(body.model,'gpt-6.2-sol');
    assert.equal(body.reasoning.effort,'xhigh');
    assert.equal(body.store,false);
    assert.doesNotMatch(body.input,/private|@|포트폴리오/);
    return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',
      text:JSON.stringify({reason:args.reason})}]}]});
  },time);
  assert.equal(result.reason,args.reason);
  await assert.rejects(suggestReason(args,'',null,time),{status:503});
});

function mailSetup() {
  const state=pilotSeed();
  const key='1'.repeat(64);
  state.pilot.credentials.ops={hash:accessHash(key),active:true};
  let saved;
  const service=createService({initial:state,clock:()=>time,persist:next=>{saved=next;}});
  const session=service.signInPilot(key).token;
  const op=service.actor('ops');
  const create=()=>service.run('outreach.create',op,{...args,siteOrigin:'https://orbis.example.com',operation_id:randomUUID()});
  const {id}=create();
  const current=()=>service.run('outreach.list',op,{})[0];
  const send=(request,token=session)=>outreachTool('outreach.send',{id,access_token:'fake-access-token',confirmed:true},
    token,fn=>fn(service),{googleClientId:'client',request});
  return {current,send,service,create,stored:()=>JSON.stringify(saved)};
}

test('회사 계정만 전송하고 동시 발송은 한 건으로 제한하며 토큰은 저장하지 않는다',async()=>{
  const {current,send,stored}=mailSetup();
  await assert.rejects(send(null,'invalid'),{status:403});
  await assert.rejects(send(async()=>Response.json({email_verified:true,email:'other@example.com'})),{status:403});
  let count=0;
  let raw;
  const request=async(url,options)=>{
    if (url.endsWith('/userinfo')) return Response.json({email_verified:true,email:sender});
    assert.equal(url,'https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
    count++;
    raw=Buffer.from(JSON.parse(options.body).raw,'base64url').toString();
    return Response.json({id:'mock-id'});
  };
  const outcomes=await Promise.allSettled([send(request),send(request)]);
  assert.equal(outcomes.filter(o=>o.status==='fulfilled').length,1);
  assert.equal(count,1);
  assert.match(raw,/To: candidate@example.com\r\n/);
  assert.match(raw,/multipart\/alternative/);
  assert.match(raw,/List-Unsubscribe-Post: List-Unsubscribe=One-Click/);
  assert.match(raw,/text\/html/);
  assert.equal(current().status,'accepted');
  assert.doesNotMatch(stored(),/fake-access-token/);
});

test('수신 거부는 이후 모든 공고를 차단하고 전송 결과가 불명확해도 다시 보내지 않는다',async()=>{
  const {service,current,create,send}=mailSetup();
  const token=current().message.unsubscribe.split('/').at(-1);
  service.unsubscribe(token);
  service.unsubscribe(token);
  assert.equal(current().status,'suppressed');
  assert.equal(current().email,undefined);
  assert.throws(create,/수신 거부/);
  const request=async(url)=>{
    if (url.endsWith('/userinfo')) return Response.json({email_verified:true,email:sender});
    throw Error('connection lost');
  };
  await assert.rejects(send(request),{status:409});
  const other=mailSetup();
  assert.equal((await other.send(request)).status,'gmail_unknown');
  await assert.rejects(other.send(request),{status:409});
});
