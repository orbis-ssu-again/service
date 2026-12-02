import { confirmed, NOTICE_VERSION, unanswered } from '../../public/contract.js';

export const now = () => new Date().toISOString();

export function emptyProfile() {
  return {
    intent: 'undecided', roles: unanswered(), skills: unanswered(), preferred_skills: [],
    experience_months: unanswered(), employment: unanswered(), work_modes: unanswered(),
    regions: unanswered(), available_from: unanswered(), compensation: unanswered(),
    excluded_org_ids: unanswered(), prior_position_ids: unanswered(), evidence: [],
  };
}

export function emptyPosition() {
  return {
    status: 'open', title: '', duties: '', role: unanswered(), required_skills: unanswered(),
    preferred_skills: [], experience_months: unanswered(), employment: unanswered(),
    work_mode: unanswered(), region: unanswered(), start_by: unanswered(), compensation: unanswered(),
    compensation_public: false, compensation_negotiable: unanswered(),
  };
}

function record(id, fields, extra = {}) {
  return { id, version: 1, confirmed_version: 1, confirmed_at: now(), fields, ...extra };
}

export function seed() {
  const profiles = {};
  const contacts = {};
  const accounts = { 'ops': { id: 'ops', label: '운영자', role: 'operator' } };
  const decisions = {};
  const organizations = {
    'org-a': { id: 'org-a', name: '모래소프트' },
    'org-b': { id: 'org-b', name: '달빛데이터' },
  };
  const people = [
    ['candidate-1', '구직자 1 · 정상 매칭', 'java', confirmed('2027-01-11'), true],
    ['candidate-2', '구직자 2 · 기술 불일치', 'javascript', confirmed('2027-01-11'), true],
    ['candidate-3', '구직자 3 · 입사일 미정', 'java', { status: 'undecided' }, true],
    ['candidate-4', '구직자 4 · 내부 매칭 미동의', 'java', confirmed('2027-01-11'), false],
  ];
  for (const [id, label, skill, date, optedIn] of people) {
    accounts[id] = { id, label, role: 'candidate' };
    contacts[id] = { name: '합성 구직자 ' + id.at(-1), email: id + '@example.invalid' };
    profiles[id] = record(id, {
      ...emptyProfile(), intent: 'active', roles: confirmed(['backend']), skills: confirmed([skill, 'sql']),
      experience_months: confirmed(12), employment: confirmed(['permanent']),
      work_modes: confirmed(['hybrid']), regions: confirmed(['pangyo']),
      available_from: date, compensation: confirmed({ min: 35000000, max: 45000000 }),
      excluded_org_ids: { status: 'explicit_none' }, prior_position_ids: { status: 'explicit_none' },
      preferred_skills: ['sql', skill],
      evidence: [{
        id: 'work-' + id, skills: [skill], description: '샘플 API 및 테스트 구현',
        source: 'self_reported',
      }],
    });
    decisions['collection:' + id] = { decision: 'granted', at: now(), notice_version: NOTICE_VERSION };
    if (optedIn) decisions['internal_match:' + id] = {
      decision: 'granted', version: 1, at: now(), notice_version: NOTICE_VERSION,
    };
  }
  accounts['candidate-5'] = { id: 'candidate-5', label: '구직자 5 · 등록 전', role: 'candidate' };
  contacts['candidate-5'] = { name: '합성 구직자 5', email: 'candidate-5@example.invalid' };
  profiles['candidate-5'] = record('candidate-5', emptyProfile(), { confirmed_version: null, confirmed_at: null });
  const positions = {};
  for (const [id, org, title, skills] of [
    ['position-a', 'org-a', '백엔드 API 개발자', ['java']],
    ['position-b', 'org-b', '데이터 서비스 개발자', ['python']],
  ]) {
    accounts[org] = { id: org, label: organizations[org].name, role: 'company', org_id: org };
    positions[id] = record(id, {
      ...emptyPosition(), title, duties: '서비스 API 설계와 테스트 작성',
      role: confirmed('backend'), required_skills: confirmed(skills), experience_months: confirmed({ min: 0, max: 36 }),
      employment: confirmed('permanent'), work_mode: confirmed('hybrid'), region: confirmed('pangyo'),
      start_by: confirmed('2027-03-01'), compensation: confirmed({ min: 36000000, max: 45000000 }),
      compensation_public: true,
    }, { org_id: org });
    decisions['company_name:' + id] = {
      decision: 'granted', version: 1, at: now(), notice_version: NOTICE_VERSION,
    };
  }
  return {
    format: 1, accounts, organizations, profiles, contacts, positions, decisions, pairs: {},
    paused: false, audit: [], receipts: {}, deliveries: {}, protection_requests: {},
  };
}
