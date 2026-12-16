import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createServer } from '../src/server.js';
import { NOTICE_VERSION, confirmed } from '../public/contract.js';

async function start(t, filename, options) {
  const server = createServer({ filename, ...options });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const close = () => new Promise(resolve => server.close(() => resolve()));
  t.after(close);
  async function call(operation, args = {}, token, mode = 'api') {
    const result = await fetch(origin + '/' + mode + '/' + operation, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
      body: JSON.stringify(args),
    });
    const payload = await result.json();
    if (!result.ok) throw Object.assign(new Error(payload.error.message), payload.error, { status: result.status });
    return payload.data;
  }
  async function signIn(id, mode = 'api') {
    const { token } = await call('demo.signIn', { account_id: id }, undefined, mode);
    return {
      token, read: (operation, args) => call(operation, args, token, mode),
      write: (operation, args, operation_id = randomUUID()) => call(operation, { ...args, operation_id }, token, mode),
    };
  }
  return { origin, close, call, signIn };
}

async function actors(t, mode = 'api', server = undefined) {
  const app = server ?? await start(t);
  const [ops, candidate, company, other] = await Promise.all(
    ['ops', 'candidate-1', 'org-a', 'org-b'].map(id => app.signIn(id, mode)));
  const rows = await ops.read('match.list');
  const item = rows.find(row => row.candidate.id === 'candidate-1' && row.position.id === 'position-a');
  const pair = { match_id: item.match_id, candidate_version: item.candidate_version, position_version: item.position_version };
  return { app, ops, candidate, company, other, pair, rows };
}

function consent(actor, context, purpose, fields, decision = 'granted') {
  return actor.write('consent.record', { ...context, purpose, fields, decision, notice_version: NOTICE_VERSION });
}

async function shareSummary({ ops, candidate, pair }, fields = ['roles', 'skills', 'experience_band']) {
  await ops.write('match.requestShare', { ...pair, purpose: 'summary_share' });
  await consent(candidate, pair, 'summary_share', fields);
  await ops.write('match.review', { ...pair, action: 'approve_summary' });
}

async function requestIdentity(scope) {
  const { ops, candidate, company, pair } = scope;
  await shareSummary(scope);
  await candidate.write('match.expressInterest', { ...pair, interest: 'interested' });
  await company.write('match.expressInterest', { ...pair, interest: 'interested' });
  await ops.write('match.requestShare', { ...pair, purpose: 'identity_share' });
}

async function approveConnection(scope, fields = ['name', 'email']) {
  await requestIdentity(scope);
  await consent(scope.candidate, scope.pair, 'identity_share', fields);
  await scope.ops.write('match.review', { ...scope.pair, action: 'approve_connection' });
}

test('합성 기준 데이터와 필수 조건 결과', async t => {
  const { app, rows, candidate, company } = await actors(t);
  assert.equal(rows.length, 6);
  const fromPositionA = id => rows.find(item => item.candidate.id === id && item.position.id === 'position-a');
  assert.equal(fromPositionA('candidate-1').eligibility, 'eligible');
  assert.equal(fromPositionA('candidate-1').evidence_confidence, 'self_reported');
  assert.equal(fromPositionA('candidate-2').checks.find(item => item.key === 'required_skills').result, 'fail');
  assert.equal(fromPositionA('candidate-3').checks.find(item => item.key === 'start_date').result, 'needs_confirmation');
  assert.equal(fromPositionA('candidate-4'), undefined);
  assert.equal((await candidate.read('match.list')).length, 1);
  assert.deepEqual(await company.read('match.list'), []);
  const health = await fetch(app.origin + '/health').then(response => response.json());
  assert.equal(health.mode, 'local_demo');
});

test('세션 역할, 조직 경계, 공유 전 존재 정보 차단', async t => {
  const scope = await actors(t);
  const { app, ops, candidate, company, other, pair } = scope;
  await assert.rejects(app.call('match.list'), { code: 'UNAUTHENTICATED' });
  await assert.rejects(app.call('match.list', {}, company.token, 'mock'), { code: 'UNAUTHENTICATED' });
  await assert.rejects(company.read('match.list', { view_as: 'operator' }), { code: 'FORBIDDEN' });
  await assert.rejects(company.read('candidate.readDraft', { candidate_id: 'candidate-1' }), { code: 'FORBIDDEN' });
  await assert.rejects(candidate.read('candidate.readDraft', { candidate_id: 'candidate-2' }), { code: 'NOT_FOUND' });
  await assert.rejects(other.read('position.readDraft', { position_id: 'position-a' }), { code: 'NOT_FOUND' });
  await assert.rejects(company.read('match.detail', pair), { code: 'NOT_FOUND' });
  await assert.rejects(ops.write('match.review', { ...pair, action: 'approve_summary' }), { code: 'ACTION_BLOCKED' });
  await ops.write('match.requestShare', { ...pair, purpose: 'summary_share' });
  const preview = await candidate.read('match.detail', pair);
  assert.equal(preview.disclosure_requests.summary_share.company_name, '모래소프트');
  await assert.rejects(consent(candidate, pair, 'summary_share', ['email']), { code: 'VALIDATION_REQUIRED' });
  await consent(candidate, pair, 'summary_share', ['skills']);
  await assert.rejects(company.read('match.detail', pair), { code: 'NOT_FOUND' });
  await ops.write('match.review', { ...pair, action: 'approve_summary' });
  const visible = await company.read('match.detail', pair);
  assert.deepEqual(visible.summary, { skills: ['java'] });
  for (const key of ['candidate', 'checks', 'identity', 'clarification']) assert.equal(Object.hasOwn(visible, key), false);
  await assert.rejects(other.read('match.detail', pair), { code: 'NOT_FOUND' });
});

test('상호 관심 → 해당 항목 동의 → 모의 연결 → 면접 결과, 동일 요청 재시도', async t => {
  const scope = await actors(t);
  const { ops, candidate, company, pair } = scope;
  await approveConnection(scope, ['name']);
  assert.equal((await company.read('match.detail', pair)).identity, undefined);
  const operation = randomUUID();
  const delivered = await Promise.all([
    ops.write('match.connect', pair, operation),
    ops.write('match.connect', pair, operation),
  ]);
  assert.equal(delivered[0].delivery_id, delivered[1].delivery_id);
  assert.equal(delivered.filter(item => item.replayed).length, 1);
  const companyView = await company.read('match.detail', pair);
  assert.equal(companyView.disclosure_state, 'connected');
  assert.deepEqual(companyView.identity, { name: '합성 구직자 1' });
  await ops.write('match.recordOutcome', { ...pair, outcome: 'interview_held' });
  assert.equal((await candidate.read('match.detail', pair)).outcome, 'interview_held');
  await assert.rejects(ops.write('match.connect', pair), { code: 'ACTION_BLOCKED' });
  await assert.rejects(ops.write('match.recordOutcome', { ...pair, outcome: 'closed' }, operation), { code: 'ACTION_BLOCKED' });
});

test('연결 직전에 신원 제공 철회, 별도 요약은 유지', async t => {
  const scope = await actors(t);
  const { ops, candidate, company, pair } = scope;
  await approveConnection(scope);
  await candidate.write('protection.withdraw', { purpose: 'identity_share', match_id: pair.match_id });
  await assert.rejects(ops.write('match.connect', pair), { code: 'ACTION_BLOCKED' });
  const visible = await company.read('match.detail', pair);
  assert.equal(visible.disclosure_state, 'summary_visible');
  assert.equal(visible.identity, undefined);
});

test('연결 후 요약 철회는 기존 공개를 닫고 후속 처리로 기록', async t => {
  const scope = await actors(t);
  const { ops, candidate, company, pair } = scope;
  await approveConnection(scope);
  const operation = randomUUID();
  await ops.write('match.connect', pair, operation);
  await candidate.write('protection.withdraw', { purpose: 'summary_share', match_id: pair.match_id });
  await assert.rejects(company.read('match.detail', pair), { code: 'NOT_FOUND' });
  const replay = await ops.write('match.connect', pair, operation);
  assert.equal(replay.replayed, true);
  assert.equal((await company.read('match.list')).length, 0);
  const { requests } = await ops.read('protection.status');
  assert.deepEqual(requests.map(item => item.stage).sort(), ['identity_share', 'summary_share']);
  await ops.write('protection.resolve', { request_id: requests[0].id });
  assert.equal((await ops.read('protection.status')).requests[0].status, 'resolved_simulated');
});

test('정규화·재확인·새 버전 동의와 운영자 보완 요청', async t => {
  const scope = await actors(t);
  const { app, ops, rows, pair, candidate } = scope;
  const undecided = rows.find(row => row.candidate.id === 'candidate-3' && row.position.id === 'position-a');
  const cand3 = await app.signIn('candidate-3');
  await ops.write('match.review', { match_id: undecided.match_id, candidate_version: 1, position_version: 1,
    action: 'request_clarification', assignee: 'candidate', check_key: 'start_date' });
  assert.equal((await cand3.read('match.detail', { match_id: undecided.match_id })).clarification.check_key, 'start_date');
  const draft = await candidate.read('candidate.readDraft');
  draft.fields.skills = confirmed(['Java', 'JS', 'sql']);
  const saved = await candidate.write('candidate.saveDraft', { version: draft.version, fields: draft.fields });
  assert.equal(saved.version, 2);
  assert.deepEqual((await candidate.read('candidate.readDraft')).fields.skills.value, ['java', 'javascript', 'sql']);
  await assert.rejects(candidate.write('candidate.confirm', { version: 1 }), { code: 'STALE_VERSION' });
  await assert.rejects(ops.write('match.requestShare', { ...pair, purpose: 'summary_share' }), { code: 'STALE_VERSION' });
  await candidate.write('candidate.confirm', { version: 2 });
  assert.deepEqual(await candidate.read('match.list'), []);
  await consent(candidate, { version: 2 }, 'internal_match');
  const current = await candidate.read('match.detail', pair);
  assert.equal(current.candidate_version, 2);
  assert.equal(current.disclosure_state, 'locked');
});

test('기업 신규 포지션, 보완 규칙, 포지션 종료로 낡은 승인 차단', async t => {
  const scope = await actors(t);
  const { ops, company, pair } = scope;
  const created = await company.write('position.create');
  await assert.rejects(company.write('position.confirm', { position_id: created.id, version: 1 }), { code: 'VALIDATION_REQUIRED' });
  const current = await company.read('position.readDraft', { position_id: 'position-a' });
  const invalid = { ...current.fields, duties: '남자만' };
  await company.write('position.saveDraft', { position_id: current.id, version: 1, fields: invalid });
  await assert.rejects(company.write('position.confirm', { position_id: current.id, version: 2 }),
    error => error.details.fields.includes('review_duties'));
  await company.write('position.saveDraft', { position_id: current.id, version: 2, fields: { ...current.fields, status: 'closed' } });
  await company.write('position.confirm', { position_id: current.id, version: 3 });
  await assert.rejects(ops.write('match.connect', pair), { code: 'STALE_VERSION' });
});

test('운영 중지 상태에서 새 공개 및 연결 차단, 철회 허용', async t => {
  const scope = await actors(t);
  const { ops, candidate, company, pair } = scope;
  await approveConnection(scope);
  await ops.write('protection.stop', { paused: true });
  const request = await candidate.write('protection.request', { action: 'deletion' });
  assert.ok((await ops.read('protection.status')).requests.some(item => item.id === request.id && item.stage === 'deletion'));
  await assert.rejects(ops.write('match.connect', pair), { code: 'ACTION_BLOCKED' });
  await candidate.write('protection.withdraw', { purpose: 'summary_share', match_id: pair.match_id });
  assert.equal((await ops.read('protection.status')).paused, true);
  assert.deepEqual(await company.read('match.list'), []);
  await ops.write('protection.stop', { paused: false });
  await assert.rejects(ops.write('match.connect', pair), { code: 'ACTION_BLOCKED' });
});

test('새 구직자는 수집·이용 허용과 버전 확인 후에만 내부 매칭 참여', async t => {
  const { app, candidate } = await actors(t);
  const newcomer = await app.signIn('candidate-5');
  const empty = await newcomer.read('candidate.readDraft');
  const sample = (await candidate.read('candidate.readDraft')).fields;
  sample.skills = confirmed(['Java', 'JS']);
  sample.preferred_skills = ['JS'];
  sample.experience_months = confirmed(0);
  sample.available_from = { status: 'undecided' };
  sample.evidence = [{ id: 'personal-api', skills: ['Java'], description: '개인 프로젝트에서 API를 구현했습니다.' }];
  assert.equal(empty.confirmed_version, null);
  assert.equal(empty.collection_consent, false);
  assert.deepEqual(await newcomer.read('match.list'), []);
  await assert.rejects(newcomer.write('candidate.saveDraft', { version: 1, fields: sample }), { code: 'CONSENT_REQUIRED' });
  await consent(newcomer, { version: 1 }, 'collection');
  await newcomer.write('candidate.saveDraft', { version: 1, fields: sample });
  const reconnected = await app.signIn('candidate-5');
  const stored = await reconnected.read('candidate.readDraft');
  assert.deepEqual(stored.fields.skills, confirmed(['java', 'javascript']));
  assert.deepEqual(stored.fields.experience_months, confirmed(0));
  assert.deepEqual(stored.fields.available_from, { status: 'undecided' });
  assert.equal(stored.fields.evidence[0].description, sample.evidence[0].description);
  await assert.rejects(consent(newcomer, { version: 2 }, 'internal_match'), { code: 'CONSENT_REQUIRED' });
  await newcomer.write('candidate.confirm', { version: 2 });
  await consent(newcomer, { version: 2 }, 'internal_match');
  assert.equal((await newcomer.read('candidate.readDraft')).handoff, 'received');
  assert.equal((await newcomer.read('match.list')).length, 1);
  await reconnected.write('candidate.saveDraft', { version: 2, fields: { ...stored.fields, work_modes: confirmed(['remote']) } });
  const updated = await newcomer.read('candidate.readDraft');
  assert.equal(updated.version, 3);
  assert.equal(updated.confirmed_version, 2);
  assert.equal(updated.internal_match_consent, false);
  assert.equal(updated.handoff, 'not_confirmed');
  await assert.rejects(consent(newcomer, { version: 3 }, 'internal_match'), { code: 'CONSENT_REQUIRED' });
  await newcomer.write('candidate.confirm', { version: 3 });
  await consent(newcomer, { version: 3 }, 'internal_match');
  assert.equal((await newcomer.read('candidate.readDraft')).handoff, 'received');
  await newcomer.write('protection.withdraw', { purpose: 'collection' });
  assert.deepEqual(await newcomer.read('match.list'), []);
});

test('모의 API 오류와 초기화가 저장형 API와 격리됨', async t => {
  const scope = await actors(t, 'mock');
  const { app, ops, company, pair } = scope;
  const live = await actors(t, 'api', app);
  await approveConnection(scope);
  await ops.read('demo.deliveryFault', { enabled: true });
  const operation = randomUUID();
  await assert.rejects(ops.write('match.connect', pair, operation), { code: 'DELIVERY_UNCONFIRMED' });
  assert.equal((await company.read('match.detail', pair)).identity, undefined);
  await ops.read('demo.deliveryFault', { enabled: false });
  await ops.write('match.connect', pair, operation);
  assert.equal((await company.read('match.detail', pair)).disclosure_state, 'connected');
  assert.deepEqual(await live.company.read('match.list'), []);
  await assert.rejects(live.ops.read('demo.reset'), { code: 'FORBIDDEN' });
  await ops.read('demo.reset');
  assert.deepEqual(await company.read('match.list'), []);
});

test('저장형 데모는 재시작 뒤 버전과 동일 작업 응답을 보존', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'orbis-test-'));
  t.after(() => rm(dir, { force: true, recursive: true }));
  const filename = join(dir, 'state.json');
  const first = await start(t, filename);
  const actor = await first.signIn('candidate-1');
  const draft = await actor.read('candidate.readDraft');
  draft.fields.evidence[0].description = '고유한 사용자 입력';
  const operation = randomUUID();
  await actor.write('candidate.saveDraft', { version: 1, fields: draft.fields }, operation);
  await first.close();
  const saved = JSON.parse(await readFile(filename, 'utf8'));
  assert.equal(saved.audit.length, 1);
  assert.doesNotMatch(JSON.stringify(saved.audit), /고유한 사용자 입력/);
  assert.doesNotMatch(JSON.stringify(saved.receipts), /고유한 사용자 입력/);
  const second = await start(t, filename);
  const borrower = await second.signIn('candidate-1');
  const after = await borrower.read('candidate.readDraft');
  assert.equal(after.version, 2);
  assert.equal(after.fields.evidence[0].description, '고유한 사용자 입력');
  assert.equal((await borrower.write('candidate.saveDraft', { version: 1, fields: draft.fields }, operation)).replayed, true);
  assert.equal((await borrower.read('candidate.readDraft')).version, 2);
});

test('구독 신청 접수와 배치 이력이 재시작 뒤 유지되고 신청 이메일은 대시보드에서 제외', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'orbis-automation-test-'));
  t.after(() => rm(dir, { force: true, recursive: true }));
  const filename = join(dir, 'state.json');
  const first = await start(t, filename, { automatic: true });
  const ops = await first.signIn('ops');
  const before = await ops.read('batch.status');
  assert.equal(before.history[0].trigger, 'scheduled');
  assert.equal(before.total_messages, 2);
  const input = {
    name: '합성 구직자', email: 'application@example.invalid', desired_role: '백엔드 개발',
    operation_id: randomUUID(), agreed: true,
  };
  await assert.rejects(first.call('subscription.applyPublic', { ...input, agreed: false }), { code: 'VALIDATION_REQUIRED' });
  const application = await first.call('subscription.applyPublic', input);
  assert.equal(application.status, 'received');
  assert.equal((await first.call('subscription.applyPublic', input)).replayed, true);
  assert.equal((await ops.read('batch.status')).total_applications, 1);
  await first.close();

  const second = await start(t, filename, { automatic: true });
  const nextOps = await second.signIn('ops');
  const after = await nextOps.read('batch.status');
  assert.equal(after.total_applications, 1);
  assert.equal(after.applications[0].name, input.name);
  assert.doesNotMatch(JSON.stringify(after), /application@example\.invalid/);
  assert.equal(after.total_messages, 2);
  assert.equal(after.history.length, before.history.length);
  assert.equal((await nextOps.write('batch.run', { kind: 'outreach' })).stats.simulated, 0);
  const mockOps = await second.signIn('ops', 'mock');
  assert.equal((await mockOps.read('batch.status')).total_applications, 0);
});
