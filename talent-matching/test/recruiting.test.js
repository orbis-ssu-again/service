import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createService } from '../src/core/service.js';
import { pilotSeed } from '../src/core/pilot.js';
import { resendMailer } from '../src/core/outbox.js';
import { openings } from '../public/features/openings.js';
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
