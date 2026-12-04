import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { NOTICE_VERSION, confirmed } from '../public/contract.js';
import { positionQuestions } from '../public/features/position-intake.js';
import { fieldsFromForm } from '../public/features/company.js';
import { createService } from '../src/core/service.js';
import { validateFields } from '../src/core/records.js';
import { main } from '../src/features/position-intake/cli.js';
import { normalizePosting } from '../src/features/position-intake/normalize.js';
import { applyPlan, emptyRegistry, IntakeFileError, planImport } from '../src/features/position-intake/plan.js';

const examples = new URL('../src/features/position-intake/examples/', import.meta.url);
const example = name => JSON.parse(readFileSync(new URL(name, examples), 'utf8'));
const write = (service, actor, operation, args = {}) =>
  service.run(operation, actor, { ...args, operation_id: randomUUID() });
const base = {
  source_id: 'SAMPLE-1', status: 'open', title: '주니어 백엔드 개발자', duties: '서비스 API 구현과 테스트',
  role: '백엔드', required_skills: ['Java'], preferred_skills: ['Spring Boot'],
  experience_years: { min: 1, max: 2 }, employment: '정규직', work_mode: '하이브리드', region: '판교',
  start_by: '2027-03-01',
};

test('Java 필수·Spring 우대, 실무 1~2년, 판교 하이브리드를 그대로 분류', () => {
  const { fields, issues } = normalizePosting(base);
  assert.deepEqual(fields.required_skills, confirmed(['java']));
  assert.deepEqual(fields.preferred_skills, ['spring']);
  assert.deepEqual(fields.experience_months, confirmed({ min: 12, max: 24 }));
  assert.deepEqual(fields.work_mode, confirmed('hybrid'));
  assert.deepEqual(fields.region, confirmed('pangyo'));
  assert.deepEqual(fields.role, confirmed('backend'));
  assert.deepEqual(fields.start_by, confirmed('2027-03-01'));
  assert.deepEqual(issues, []);
  assert.doesNotThrow(() => validateFields('position', fields));
});

test('시작일이 내년 초면 미정으로 두고 보완 질문을 표시', () => {
  const { fields, issues } = normalizePosting({ ...base, start_by: '내년 초' });
  assert.deepEqual(fields.start_by, { status: 'undecided' });
  assert.ok(issues.includes('start_by'));
  const questions = positionQuestions(fields, []);
  assert.equal(questions.length, 1);
  assert.equal(questions[0].field, 'start_by');
  assert.equal(questions[0].blocking, false);
});

test('채용 상태가 없으면 초안을 만들지 않고, 종료가 명시되면 보존', () => {
  const { status, ...rest } = base;
  assert.deepEqual(normalizePosting(rest), { source_id: 'SAMPLE-1', fields: null, issues: ['status'], unknown_skills: [] });
  assert.equal(normalizePosting({ ...base, status: 'closed' }).fields.status, 'closed');
  assert.equal(normalizePosting({ ...base, status: '마감' }).fields.status, 'closed');
});

test('보상 미공개·협의 여부 미확인은 따로 두고 액수를 다시 묻지 않음', () => {
  const { fields, issues } = normalizePosting({ ...base, compensation: { public: false } });
  assert.equal(fields.compensation_public, false);
  assert.deepEqual(fields.compensation, { status: 'declined' });
  assert.deepEqual(fields.compensation_negotiable, { status: 'unanswered' });
  assert.ok(!issues.includes('compensation'));
  const open = normalizePosting({ ...base, compensation: { public: true, min: 38000000, max: 46000000, negotiable: true } }).fields;
  assert.deepEqual(open.compensation, confirmed({ min: 38000000, max: 46000000 }));
  assert.deepEqual(open.compensation_negotiable, confirmed(true));
});

test('차별 표현·사전에 없는 기술·3년 초과 경력은 보완 필요', () => {
  const { fields, issues, unknown_skills: unknown } = normalizePosting({
    ...base, role: '웹 개발', duties: '웹 서비스 개발, 남자만', required_skills: ['Java', 'jQuery'], experience_years: { min: 1, max: 5 },
  });
  assert.deepEqual(fields.required_skills, confirmed(['java']));
  assert.deepEqual(unknown, ['jQuery']);
  for (const issue of ['role', 'review_duties', 'unknown_skills', 'experience_months']) assert.ok(issues.includes(issue), issue);
});

test('첫 수집은 모두 신규 적용 대기, 적용 후 재수집에서 변경·종료·중복·보완 필요를 구분', () => {
  const v1 = planImport({ file: example('moraesoft-postings-v1.json'), registry: example('registry-initial.json') });
  assert.equal(v1.organization.org_id, 'org-a');
  assert.deepEqual(v1.items.map(item => [item.source_id, item.action, item.apply_state]), [
    ['MS-BE-001', 'new', 'pending'], ['MS-FE-002', 'new', 'pending'], ['MS-APP-004', 'new', 'pending'],
  ]);
  const registry = applyPlan(example('registry-initial.json'), v1, {
    'moraesoft/MS-BE-001': 'position-a', 'moraesoft/MS-FE-002': 'position-ms-fe-002', 'moraesoft/MS-APP-004': 'position-ms-app-004',
  });
  const saved = example('registry-after-v1.json');
  const withoutTime = postings => Object.fromEntries(Object.entries(postings).map(([key, { applied_at: _, ...rest }]) => [key, rest]));
  assert.deepEqual(withoutTime(registry.postings), withoutTime(saved.postings), '예시 등록 이력은 v1 적용 결과와 같다');

  const v2 = planImport({ file: example('moraesoft-postings-v2.json'), registry });
  const byId = Object.groupBy(v2.items, item => item.source_id);
  const [update] = byId['MS-BE-001'];
  assert.equal(update.action, 'update');
  assert.equal(update.position_id, 'position-a');
  assert.deepEqual(update.changed_fields, ['experience_months', 'start_by']);
  assert.equal(update.apply_state, 'pending');

  const [close] = byId['MS-FE-002'];
  assert.equal(close.action, 'close');
  assert.equal(close.matching_stop, true);
  assert.equal(close.apply_state, 'pending');

  assert.deepEqual(byId['MS-APP-004'].map(item => [item.action, item.reason]), [['duplicate', 'unchanged'], ['duplicate', 'same_file']]);
  assert.ok(byId['MS-APP-004'].every(item => item.apply_state === null));

  const [data] = byId['MS-DA-003'];
  assert.equal(data.action, 'new');
  assert.equal(data.needs_info, true);
  assert.equal(data.apply_state, 'pending', '시작일 미정은 확정을 막지 않는다');

  const [web] = byId['MS-WEB-005'];
  assert.equal(web.action, 'new');
  assert.equal(web.apply_state, 'needs_info');
  assert.deepEqual(v2.summary, { new: 2, update: 1, close: 1, duplicate: 2, ignored: 0, needs_info: 2 });

  // 미리보기는 등록 이력을 바꾸지 않는다.
  assert.equal(Object.keys(registry.postings).length, 3);
});

test('공고는 조직 출처 식별자와 함께 비교해 다른 기업 포지션을 건드리지 않음', () => {
  const plan = planImport({ file: example('moondata-postings.json'), registry: example('registry-after-v1.json') });
  const [same, missing] = plan.items;
  assert.equal(plan.organization.org_id, 'org-b');
  assert.equal(same.key, 'moondata/MS-BE-001');
  assert.equal(same.action, 'new');
  assert.equal(same.position_id, null);
  assert.equal(missing.action, 'needs_info');
  assert.deepEqual(missing.issues, ['status']);

  const unknown = planImport({ file: { ...example('moraesoft-postings-v1.json'), organization: { source_id: 'unknown-co' } } });
  assert.equal(unknown.organization.org_id, null);
  assert.ok(unknown.items.every(item => item.apply_state === 'needs_info' && item.issues[0] === 'organization'));
});

test('구분 문자가 들어간 이전 등록 이력을 다른 조직에 연결하지 않는다', () => {
  const portal = example('moraesoft-postings-v1.json');
  const registry = { ...emptyRegistry(), organizations: { 'demo-tier': 'org-a', 'demo-tier/group': 'org-b' },
    postings: { 'demo-tier/group/demo-posting': { position_id: 'position-a', org_id: 'org-a', status: 'open' } } };
  const file = { ...portal, organization: { source_id: 'demo-tier/group' },
    postings: [{ ...base, source_id: 'demo-posting' }] };
  const plan = planImport({ file, registry });
  const [item] = plan.items;
  assert.equal(item.action, 'new');
  assert.equal(item.position_id, null);
  const applied = applyPlan(registry, plan, { [item.key]: 'position-b' });
  assert.equal(applied.postings['demo-tier/group/demo-posting'].position_id, 'position-a');
  assert.equal(planImport({ file, registry: applied }).items[0].position_id, 'position-b');
});

test('공고 폼에서 6~18개월과 비공개 연봉을 정밀도 손실 없이 재저장한다', () => {
  const { fields } = normalizePosting(base);
  fields.experience_months = confirmed({ min: 6, max: 18 });
  fields.compensation = confirmed({ min: 40000001, max: 50000001 });
  fields.compensation_public = false;
  const values = { status: 'open', title: fields.title, duties: fields.duties, role: 'backend',
    employment: 'permanent', work_mode: 'hybrid', region: 'pangyo', experience_min: '6', experience_max: '18',
    start_by: '2027-03-01', compensation_min: '40000001', compensation_max: '50000001', compensation_negotiable: '' };
  const elements = Object.fromEntries(Object.entries(values).map(([name, value]) => [name, { value }]));
  elements.no_required_skills = { checked: false };
  elements.compensation_public = { checked: false };
  const form = { elements, querySelectorAll: query => [{ value: query.includes('required') ? 'java' : 'spring' }] };
  const saved = fieldsFromForm(form, fields);
  assert.deepEqual(saved.experience_months, fields.experience_months);
  assert.deepEqual(saved.compensation, fields.compensation);
  assert.equal(saved.compensation_public, false);
});

test('종료 공고가 등록 이력에 없으면 새로 만들지 않음', () => {
  const registry = { ...emptyRegistry(), organizations: { moraesoft: 'org-a' } };
  const plan = planImport({ file: { ...example('moraesoft-postings-v1.json'), postings: [{ ...base, status: 'closed' }] }, registry });
  assert.equal(plan.items[0].action, 'ignored');
  assert.equal(plan.items[0].apply_state, null);
});

test('지원하지 않는 파일 형식은 거부', () => {
  assert.throws(() => planImport({ file: { postings: [] } }), IntakeFileError);
  assert.throws(() => planImport({ file: example('moraesoft-postings-v1.json'), registry: { postings: {} } }), IntakeFileError);
});

test('로컬 명령 미리보기는 상태별로 출력하고 아무것도 저장하지 않음', () => {
  const output = [];
  const errors = [];
  const code = main([
    new URL('moraesoft-postings-v2.json', examples).pathname,
    '--registry', new URL('registry-after-v1.json', examples).pathname,
  ], { log: line => output.push(line), error: line => errors.push(line) });
  assert.equal(code, 0);
  const text = output.join('\n');
  for (const label of ['[변경] MS-BE-001', '[종료] MS-FE-002', '[중복] MS-APP-004', '[신규·보완 필요] MS-DA-003', '매칭 중단 대상', '적용 대기']) {
    assert.ok(text.includes(label), label);
  }
  assert.equal(main(['missing-file.json'], { log: () => {}, error: line => errors.push(line) }), 1);
  assert.match(errors.at(-1), /읽지 못했습니다/);
});

test('기업 담당자 등록 → 확정 → 필수 조건 수정 시 새 버전 재확인 → 종료, 다른 기업은 조회 불가', () => {
  const service = createService();
  const company = service.actor('org-a');
  const other = service.actor('org-b');
  const created = write(service, company, 'position.create');
  let draft = service.run('position.readDraft', company, { position_id: created.id });
  const { fields } = normalizePosting(base);
  write(service, company, 'position.saveDraft', { position_id: created.id, version: draft.version, fields });
  draft = service.run('position.readDraft', company, { position_id: created.id });
  assert.deepEqual(draft.confirmation_issues, []);
  write(service, company, 'position.confirm', { position_id: created.id, version: draft.version });
  write(service, company, 'consent.record', {
    position_id: created.id, version: draft.version, purpose: 'company_name', decision: 'granted', notice_version: NOTICE_VERSION,
  });
  draft = service.run('position.readDraft', company, { position_id: created.id });
  assert.equal(draft.confirmed_version, draft.version);
  assert.equal(draft.company_name_consent, true);

  // 필수 기술을 바꾸면 버전이 올라가고 확인한 버전과 달라진다.
  const changed = { ...draft.fields, required_skills: confirmed(['java', 'sql']) };
  write(service, company, 'position.saveDraft', { position_id: created.id, version: draft.version, fields: changed });
  draft = service.run('position.readDraft', company, { position_id: created.id });
  assert.notEqual(draft.confirmed_version, draft.version);
  assert.equal(draft.company_name_consent, false, '사명 공개는 확인한 버전에만 적용된다');
  write(service, company, 'position.confirm', { position_id: created.id, version: draft.version });

  // 채용 종료도 새 버전으로 확정한다.
  draft = service.run('position.readDraft', company, { position_id: created.id });
  write(service, company, 'position.saveDraft', { position_id: created.id, version: draft.version, fields: { ...draft.fields, status: 'closed' } });
  draft = service.run('position.readDraft', company, { position_id: created.id });
  write(service, company, 'position.confirm', { position_id: created.id, version: draft.version });
  assert.equal(service.run('position.list', company, {}).find(item => item.id === created.id).status, 'closed');

  assert.ok(!service.run('position.list', other, {}).some(item => item.id === created.id));
  assert.throws(() => service.run('position.readDraft', other, { position_id: created.id }), { code: 'NOT_FOUND' });
});

test('미공개 보상과 미확인 협의 여부는 확정을 막지 않음', () => {
  const service = createService();
  const company = service.actor('org-b');
  const created = write(service, company, 'position.create');
  const draft = service.run('position.readDraft', company, { position_id: created.id });
  const { fields } = normalizePosting({ ...base, compensation: { public: false }, start_by: '내년 초' });
  write(service, company, 'position.saveDraft', { position_id: created.id, version: draft.version, fields });
  const saved = service.run('position.readDraft', company, { position_id: created.id });
  assert.deepEqual(saved.confirmation_issues, []);
  assert.deepEqual(positionQuestions(saved.fields, saved.confirmation_issues).map(item => item.field), ['start_by']);
  assert.doesNotThrow(() => write(service, company, 'position.confirm', { position_id: created.id, version: saved.version }));
});
