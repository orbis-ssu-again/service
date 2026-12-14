import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canonicalUrl, normalizeDetail, salaryEvidence } from '../scripts/aside-jobs/normalize.js';

const checkedAt = Date.parse('2026-12-11T08:00:00Z');
const url = 'https://job-boards.greenhouse.io/example/jobs/123';
const candidate = {
  sourceId: '123', company: 'Example', provider: 'greenhouse', title: '백엔드 개발자',
  url, location: 'Seoul, South Korea', postedByBoard: true,
};
const detail = {
  status: 'detail', active: true, finalUrl: url,
  content: {
    locations: [], regionRequirements: [], metadata: '', text: '',
    blocks: [
      { heading: true, value: '◆ 우리 팀과 함께할 미션을 소개합니다.' },
      { value: '채용 플랫폼 API를 운영합니다.' },
      { heading: true, value: '필수요건' },
      { heading: true, value: '서비스 개발 역량' },
      { value: '소프트웨어 개발 경력 3년 이상' },
      { heading: true, value: '우대사항' },
      { value: 'PostgreSQL 운영 경험' },
      { heading: true, major: true, value: '채용 과정' },
      { value: '서류 전형 후 면접이 있습니다.' },
    ],
  },
};

test('keeps job IDs in query-based careers links when removing tracking parameters', () => {
  assert.equal(canonicalUrl('https://www.coupang.jobs/en/jobs/?gh_jid=12&utm_source=a'),
    'https://www.coupang.jobs/en/jobs?gh_jid=12');
  assert.equal(canonicalUrl('https://toss.im/career/job-detail?job_id=45&gh_src=a'),
    'https://toss.im/career/job-detail?job_id=45');
  assert.equal(canonicalUrl('https://boards.greenhouse.io/example/jobs/123?gh_jid=123'),
    'https://job-boards.greenhouse.io/example/jobs/123');
});

test('extracts role sections, including nested qualification labels and source links', () => {
  const result = normalizeDetail(candidate, detail, checkedAt);
  assert.equal(result.status, 'saved');
  assert.deepEqual(result.posting.duties, ['채용 플랫폼 API를 운영합니다.']);
  assert.ok(result.posting.qualifications.includes('소프트웨어 개발 경력 3년 이상'));
  assert.deepEqual(result.posting.preferred_qualifications, ['PostgreSQL 운영 경험']);
  assert.deepEqual(result.posting.experience, ['소프트웨어 개발 경력 3년 이상']);
  assert.equal(result.posting.source_url, url);
  assert.equal(result.posting.salary, null);
});

test('excludes expired jobs, talent pools, and postings without a verified domestic workplace', () => {
  assert.equal(normalizeDetail(candidate, {
    ...detail, content: { ...detail.content, deadline: '2026-12-10' },
  }, checkedAt).status, 'closed');
  assert.equal(normalizeDetail({ ...candidate, title: 'Open Application — Talent Pool' }, detail, checkedAt).status, 'talent_pool');
  assert.equal(normalizeDetail({ ...candidate, location: 'Tokyo' }, {
    ...detail, content: { ...detail.content, text: 'Work from anywhere on earth, but together – a global team' },
  }, checkedAt).status, 'location_unverified');
  assert.equal(normalizeDetail({ ...candidate, location: 'Remote worldwide' }, detail, checkedAt).status, 'saved');
});

test('retains published pay terms and rejects resumes, equipment budgets and revenue as salary', () => {
  assert.deepEqual(salaryEvidence([
    '연봉 5,000만원~7,000만원', '급여는 회사 내규에 따릅니다.', '장비 예산 500만원',
    '이력서에 희망 연봉을 기재해 주세요.', 'Achieving revenue targets of $1M per year',
    'No changes in employment type or salary during this period.',
  ]), ['연봉 5,000만원~7,000만원', '급여는 회사 내규에 따릅니다.']);
  const normalized = normalizeDetail(candidate, {
    ...detail, content: { ...detail.content, blocks: [...detail.content.blocks, { value: '* 월 급여: 300만원 이상' }] },
  }, checkedAt);
  assert.deepEqual(normalized.posting.salary_evidence, ['* 월 급여: 300만원 이상']);
});
