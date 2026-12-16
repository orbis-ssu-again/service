import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer as httpServer, request as httpRequest } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { confirmed, NOTICE_VERSION } from '../public/contract.js';
import { ensureAutomation } from '../src/core/automation.js';
import { accessHash, pilotSeed } from '../src/core/pilot.js';
import { resendMailer } from '../src/core/outbox.js';
import { createServer } from '../src/server.js';
import { createVercelHandler } from '../api/runtime.js';

const origin = new URL('https://pilot.example.test');
const code = () => randomBytes(32).toString('hex');

async function launch({ filename, operatorKey, mailer, automatic = false, handler }) {
  const server = handler ? httpServer(handler) : createServer({ filename, automatic, pilot: { origin, operatorKey, mailer } });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = 'http://127.0.0.1:' + server.address().port;
  async function call(operation, args = {}, cookie, path = 'api', source = origin.origin, authorization) {
    return new Promise((resolve, reject) => {
      const request = httpRequest(address + '/' + path + '/' + operation, {
        method: 'POST', headers: {
          'Content-Type': 'application/json', Host: origin.host, ...(source && { Origin: source }),
          ...(cookie && { Cookie: cookie }), ...(authorization && { Authorization: authorization }),
        },
      }, response => {
        let body = '';
        response.setEncoding('utf8').on('data', chunk => { body += chunk; });
        response.on('error', reject);
        response.on('end', () => {
          const result = JSON.parse(body);
          if (response.statusCode !== 200) {
            reject(Object.assign(new Error(result.error.message), result.error, { status: response.statusCode }));
          } else {
            resolve({ data: result.data, cookie: response.headers['set-cookie']?.[0] });
          }
        });
      });
      request.on('error', reject);
      request.end(JSON.stringify(args));
    });
  }
  async function signIn(code) {
    const result = await call('auth.signIn', { code });
    assert.match(result.cookie, /^__Host-orbis=.+HttpOnly; SameSite=Strict; Max-Age=28800; Secure$/);
    assert.equal(result.data.token, undefined);
    const cookie = result.cookie.split(';')[0];
    return {
      actor: result.data.actor, cookie,
      read: async (operation, args) => (await call(operation, args, cookie)).data,
      write: async (operation, args = {}) => (await call(operation, { ...args, operation_id: randomUUID() }, cookie)).data,
    };
  }
  return { call, signIn, close: () => new Promise(resolve => server.close(resolve)) };
}

async function invite(ops, role, number) {
  const token = code();
  const person = await ops.write('pilot.createAccount', {
    role, name: '테스트 참가자 ' + number, company: '테스트 스타트업 ' + number,
    email: 'participant-' + number + '@example.invalid', credential_hash: accessHash(token),
  });
  return { ...person, token };
}

const consent = (actor, purpose, context, fields) => actor.write('consent.record', {
  ...context, purpose, fields, decision: 'granted', notice_version: NOTICE_VERSION,
});

async function register(candidate, company) {
  let draft = await candidate.read('candidate.readDraft');
  await consent(candidate, 'collection', { version: draft.version });
  draft = await candidate.write('candidate.saveDraft', { version: draft.version, fields: {
    ...draft.fields, intent: 'active', roles: confirmed(['backend']), skills: confirmed(['java']),
    experience_months: confirmed(12), employment: confirmed(['permanent']), work_modes: confirmed(['hybrid']),
    regions: confirmed(['pangyo']), available_from: confirmed('2027-01-01'),
    compensation: confirmed({ min: 40000000, max: 50000000 }),
    excluded_org_ids: { status: 'explicit_none' }, prior_position_ids: { status: 'explicit_none' },
  } });
  await candidate.write('candidate.confirm', { version: draft.version });
  await consent(candidate, 'internal_match', { version: draft.version });
  const position = await company.write('position.create');
  const saved = await company.read('position.readDraft', { position_id: position.id });
  const job = await company.write('position.saveDraft', { position_id: saved.id, version: saved.version, fields: {
    ...saved.fields, title: '개발자', duties: 'API 및 테스트 개발', role: confirmed('backend'),
    required_skills: confirmed(['java']), experience_months: confirmed({ min: 6, max: 18 }),
    employment: confirmed('permanent'), work_mode: confirmed('hybrid'), region: confirmed('pangyo'),
    start_by: confirmed('2027-01-20'), compensation: confirmed({ min: 40000001, max: 50000001 }),
    compensation_public: false,
  } });
  const version = { position_id: job.id, version: job.version };
  await company.write('position.confirm', version);
  await consent(company, 'company_name', version);
  return version;
}

test('초대형 HTTP 파일럿에서 진입→수집→제안→동의→공개→결과→재시작→삭제가 연결된다', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'orbis-live-test-'));
  const filename = join(dir, 'pilot.json');
  const operatorKey = code();
  let app = await launch({ filename, operatorKey });
  t.after(async () => { await app.close(); await rm(dir, { recursive: true, force: true }); });
  await assert.rejects(app.call('match.list'), { status: 401 });
  await assert.rejects(app.call('demo.signIn', { account_id: 'ops' }), { status: 404 });
  await assert.rejects(app.call('auth.signIn', { code: operatorKey }, undefined, 'mock'), { status: 404 });
  await assert.rejects(app.call('auth.signIn', { code: operatorKey }, undefined, 'api', 'https://other.example.test'), { status: 403 });
  let ops = await app.signIn(operatorKey);
  assert.deepEqual(await ops.read('pilot.accounts'), []);

  const candidateKey = await invite(ops, 'candidate', 1);
  const companyKey = await invite(ops, 'company', 2);
  const otherKey = await invite(ops, 'company', 3);
  let candidate = await app.signIn(candidateKey.token);
  let company = await app.signIn(companyKey.token);
  const other = await app.signIn(otherKey.token);
  await assert.rejects(candidate.read('pilot.accounts'), { status: 403 });
  await assert.rejects(candidate.write('pilot.preferencesSet', { opted_in: true }), { status: 403 });
  const { position_id } = await register(candidate, company);
  await assert.rejects(other.read('position.readDraft', { position_id }), { status: 404 });
  assert.deepEqual(await candidate.read('match.list'), []);
  assert.deepEqual(await company.read('match.list'), []);
  await candidate.write('pilot.preferencesSet', { opted_in: true });
  const collect = await ops.write('batch.run', { kind: 'collection' });
  assert.deepEqual([collect.stats.candidates, collect.stats.positions], [1, 1]);
  assert.equal((await ops.write('batch.run', { kind: 'outreach' })).stats.posted, 2);
  assert.equal((await ops.write('batch.run', { kind: 'outreach' })).stats.duplicate, 1);
  const [proposal] = await candidate.read('match.list');
  const [anonymous] = await company.read('match.list');
  assert.equal(anonymous.proposal, true);
  assert.equal(anonymous.summary, undefined);
  assert.equal(anonymous.identity, undefined);
  assert.equal(proposal.position.compensation.status, 'unanswered');
  assert.equal(await other.read('match.list').then(rows => rows.length), 0);
  const pair = { match_id: proposal.match_id, candidate_version: proposal.candidate_version,
    position_version: proposal.position_version };
  assert.equal(anonymous.match_id, pair.match_id);
  await assert.rejects(other.read('match.detail', pair), { status: 404 });
  const rotated = code();
  await ops.write('pilot.access', { account_id: other.actor.id, credential_hash: accessHash(rotated), action: 'rotate' });
  await assert.rejects(other.read('auth.me'), { status: 401 });
  await assert.rejects(app.signIn(otherKey.token), { status: 401 });
  const newSession = await app.signIn(rotated);
  await ops.write('pilot.access', { account_id: other.actor.id, action: 'disable' });
  await assert.rejects(newSession.read('auth.me'), { status: 401 });
  await assert.rejects(ops.write('match.requestShare', { ...pair, purpose: 'summary_share' }), { status: 409 });
  await candidate.write('match.expressInterest', { ...pair, interest: 'interested' });
  await company.write('match.expressInterest', { ...pair, interest: 'interested' });
  assert.ok((await candidate.read('match.detail', pair)).disclosure_requests.summary_share);
  await consent(candidate, 'summary_share', pair, ['roles', 'skills']);
  await ops.write('match.review', { ...pair, action: 'approve_summary' });
  assert.deepEqual((await company.read('match.detail', pair)).summary.skills, ['java']);
  await ops.write('match.requestShare', { ...pair, purpose: 'identity_share' });
  await consent(candidate, 'identity_share', pair, ['email']);
  await ops.write('match.review', { ...pair, action: 'approve_connection' });
  assert.equal((await ops.write('match.connect', pair)).status, 'shared');
  assert.deepEqual((await company.read('match.detail', pair)).identity, { email: 'participant-1@example.invalid' });
  await ops.write('match.recordOutcome', { ...pair, outcome: 'interview_held' });
  assert.ok((await ops.read('match.detail', pair)).feedback_timeline.some(event => event.type === 'interview_held'));
  assert.equal((await company.read('match.detail', pair)).feedback_timeline, undefined);
  const beforeRestart = await readFile(filename, 'utf8');
  assert.equal(beforeRestart.includes(operatorKey) || beforeRestart.includes(candidateKey.token), false);

  await app.close();
  app = await launch({ filename, operatorKey });
  ops = await app.signIn(operatorKey);
  candidate = await app.signIn(candidateKey.token);
  company = await app.signIn(companyKey.token);
  assert.equal((await ops.read('batch.status')).total_messages, 2);
  assert.equal((await company.read('match.detail', pair)).identity.email, 'participant-1@example.invalid');
  await candidate.write('protection.withdraw', { ...pair, purpose: 'identity_share' });
  assert.equal((await company.read('match.detail', pair)).identity, undefined);
  const deletion = await candidate.write('protection.request', { action: 'deletion' });
  await ops.write('protection.resolve', { request_id: deletion.id });
  await assert.rejects(candidate.read('auth.me'), { status: 401 });
  await assert.rejects(app.signIn(candidateKey.token), { status: 401 });
  assert.deepEqual(await company.read('match.list'), []);
  assert.doesNotMatch(await readFile(filename, 'utf8'), /participant-1@example\.invalid/);
});

test('구직자가 코드 없이 구독 상담을 신청하고 운영자는 기존 기업 접수도 조회한다', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'orbis-subscription-test-'));
  const filename = join(dir, 'pilot.json');
  const operatorKey = code();
  const existing = pilotSeed();
  const legacy = {
    id: randomUUID(), company: '기존 문의 기업', email: 'company@example.invalid',
    position: '웹 개발자', received_at: '2026-12-10T00:00:00.000Z', status: 'received', agreed: true,
  };
  ensureAutomation(existing).applications[legacy.id] = legacy;
  await writeFile(filename, JSON.stringify(existing));
  const app = await launch({ filename, operatorKey });
  t.after(async () => { await app.close(); await rm(dir, { recursive: true, force: true }); });

  const input = {
    name: '테스트 구직자', email: 'Subscription@example.invalid', desired_role: '앱 개발자',
    agreed: true, operation_id: randomUUID(), actor_id: 'ops',
  };
  await assert.rejects(app.call('subscription.apply', input), { status: 401 });
  await assert.rejects(app.call('subscription.applyPublic', input, null, 'api', 'https://other.example.test'), { status: 403 });
  await assert.rejects(app.call('subscription.applyPublic', { ...legacy, operation_id: randomUUID() }),
    { code: 'VALIDATION_REQUIRED', status: 422, details: { fields: ['name', 'desired_role'] } });
  await assert.rejects(app.call('subscription.applyPublic', { ...input, agreed: false }), { code: 'VALIDATION_REQUIRED', status: 422 });
  const { data: receipt } = await app.call('subscription.applyPublic', input);
  assert.equal(receipt.status, 'received');
  assert.equal(receipt.email, undefined);
  const { data: replay } = await app.call('subscription.applyPublic', input);
  assert.equal(replay.id, receipt.id);

  await assert.rejects(app.call('batch.status'), { status: 401 });
  const operator = await app.signIn(operatorKey);
  const report = await operator.read('batch.status');
  assert.equal(report.total_applications, 2);
  const [newApplication, oldApplication] = report.applications;
  assert.equal(newApplication.name, input.name);
  assert.equal(newApplication.desired_role, input.desired_role);
  assert.equal(newApplication.email, 'subscription@example.invalid');
  assert.equal(oldApplication.company, legacy.company);
  assert.equal(oldApplication.position, legacy.position);
  const state = JSON.parse(await readFile(filename, 'utf8'));
  assert.equal(state.automation.applications[receipt.id].actor_id, undefined);
  const candidate = await invite(operator, 'candidate', 1);
  const participant = await app.signIn(candidate.token);
  await assert.rejects(participant.read('batch.status'), { status: 403 });
  const company = await invite(operator, 'company', 2);
  const employer = await app.signIn(company.token);
  await assert.rejects(employer.write('subscription.apply', legacy), { status: 404 });
});

test('이메일은 동의한 계정에만 준비하고 철회 후 대기 중인 발송을 취소한다', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'orbis-outbox-test-'));
  const filename = join(dir, 'pilot.json');
  const operatorKey = code();
  const sent = [];
  let app = await launch({ filename, operatorKey, mailer: async item => { sent.push(item); return 'accepted'; } });
  t.after(async () => { await app.close(); await rm(dir, { recursive: true, force: true }); });
  let ops = await app.signIn(operatorKey);
  const a = await invite(ops, 'candidate', 1);
  const b = await invite(ops, 'company', 2);
  const candidate = await app.signIn(a.token);
  const company = await app.signIn(b.token);
  await register(candidate, company);
  await candidate.write('pilot.preferencesSet', { opted_in: true });
  await company.write('pilot.preferencesSet', { opted_in: true });
  await ops.write('batch.run', { kind: 'collection' });
  await ops.write('batch.run', { kind: 'outreach' });
  assert.equal((await ops.read('batch.status')).email.pending, 2);
  await candidate.write('pilot.preferencesSet', { opted_in: false });
  await app.close();
  app = await launch({ filename, operatorKey, automatic: true,
    mailer: async item => { sent.push(item); return 'accepted'; } });
  ops = await app.signIn(operatorKey);
  const deadline = Date.now() + 4000;
  while (!(await ops.read('batch.status')).email.accepted && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.deepEqual(sent.map(item => item.email), ['participant-2@example.invalid']);
  assert.deepEqual((await ops.read('batch.status')).email, { enabled: true, pending: 0, accepted: 1, failed: 0 });
});

test('발송 연동은 고정 주소와 중복 방지 키를 사용하고 일시 장애만 재시도한다', async () => {
  const bodies = [];
  const mail = resendMailer({ key: 'test', from: 'reply@example.invalid', origin: origin.origin,
    request: async (url, options) => {
      bodies.push({ url, key: options.headers['Idempotency-Key'], data: JSON.parse(options.body) });
      return { ok: false, status: bodies.length === 1 ? 429 : 400 };
    } });
  const input = { id: 'message-1', email: 'contact@example.invalid' };
  assert.equal(await mail(input), 'queued');
  assert.equal(await mail(input), 'failed');
  assert.deepEqual(bodies[0], bodies[1]);
  assert.equal(bodies[0].url, 'https://api.resend.com/emails');
  assert.equal(bodies[0].key, 'orbis/message-1');
  assert.match(bodies[0].data.text, /https:\/\/pilot\.example\.test\/matches/);
});

test('Vercel 참가자 로그인에서 Supabase 예약 매칭과 동의 기반 이메일까지 연결된다', async t => {
  const env = {
    ORBIS_PILOT_ORIGIN: origin.origin,
    ORBIS_OPERATOR_KEY: code(),
    ORBIS_SCHEDULER_SECRET: code(),
    SUPABASE_URL: 'https://project.supabase.co',
    SUPABASE_SECRET_KEY: 'sb_secret_test',
    ORBIS_RESEND_API_KEY: 're_synthetic', ORBIS_MAIL_FROM: 'notices@example.invalid',
  };
  let state = null;
  let generation = 0;
  let conflicts = 0;
  let concurrentWrite = false;
  const sent = [];
  const provider = async (url, { headers, body }) => {
    const args = JSON.parse(body);
    if (url === 'https://api.resend.com/emails') {
      assert.equal(headers.Authorization, 'Bearer re_synthetic');
      sent.push({ key: headers['Idempotency-Key'], data: args });
      return Response.json({ id: 'email-synthetic' });
    }
    assert.equal(headers.apikey, env.SUPABASE_SECRET_KEY);
    assert.equal(headers.Authorization, undefined);
    if (url.endsWith('/rpc/orbis_read_state')) return Response.json({ state, generation: String(generation) });
    assert.ok(url.endsWith('/rpc/orbis_commit_state'));
    if (concurrentWrite) { concurrentWrite = false; generation += 1; }
    if (args.expected_generation !== String(generation)) { conflicts += 1; return Response.json(false); }
    state = args.snapshot;
    generation += 1;
    return Response.json(true);
  };

  let web = await launch({ handler: createVercelHandler(env, provider) });
  t.after(() => web.close());
  await assert.rejects(web.call('auth.me'), { status: 401 });
  await assert.rejects(web.call('batch-tick', {}, undefined, 'api', null), { status: 401 });
  const ops = await web.signIn(env.ORBIS_OPERATOR_KEY);
  concurrentWrite = true;
  const people = await Promise.all([invite(ops, 'candidate', 1), invite(ops, 'company', 2)]);
  assert.ok(conflicts > 0);
  const [candidate, company] = await Promise.all(people.map(person => web.signIn(person.token)));
  await register(candidate, company);
  await candidate.write('pilot.preferencesSet', { opted_in: true });
  await assert.rejects(company.write('subscription.apply', {}), { status: 404 });
  await assert.rejects(web.call('subscription.applyPublic', {}), { status: 404 });
  await web.call('runtime?orbis_route=tick', {}, undefined, 'api', null, 'Bearer ' + env.ORBIS_SCHEDULER_SECRET);
  assert.equal((await company.read('match.list')).length, 1);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].data.to, ['participant-1@example.invalid']);
  assert.match(sent[0].key, /^orbis\//);

  await web.close();
  web = await launch({ handler: createVercelHandler(env, provider) });
  assert.equal((await web.call('runtime?orbis_route=auth.me', {}, candidate.cookie)).data.actor.role, 'candidate');
  assert.equal((await web.call('match.list', {}, company.cookie)).data.length, 1);
  await web.call('batch-tick', {}, undefined, 'api', null, 'Bearer ' + env.ORBIS_SCHEDULER_SECRET);
  assert.equal(sent.length, 1);
  assert.doesNotMatch(JSON.stringify(state), new RegExp(env.ORBIS_OPERATOR_KEY));
});

test('구독 출시 알림은 이메일만 접수하며 기업 신청 및 비활성 결제는 거부한다',async t=>{
  const operatorKey=code();
  const app=await launch({operatorKey});
  t.after(app.close);
  const input={email:'waitlist@example.invalid',agreed:true,operation_id:randomUUID(),purpose:'launch'};
  for (const fields of [{purpose:'company_free'},{company:'test'},{audience:'company'}]) {
    await assert.rejects(app.call('subscription.applyPublic',{...input,...fields}),{status:422});
  }
  await assert.rejects(app.call('subscription.applyPublic',{...input,purpose:'checkout'}),{status:404});
  await app.call('subscription.applyPublic',{...input,name:'ignore',desired_role:'ignore'});
  const ops=await app.signIn(operatorKey);
  const {applications}=await ops.read('batch.status');
  assert.equal(applications.length,1);
  assert.equal(applications[0].purpose,'launch');
  assert.equal(applications[0].email,input.email);
  assert.equal(applications[0].name,undefined);
  assert.equal(applications[0].desired_role,undefined);
});
