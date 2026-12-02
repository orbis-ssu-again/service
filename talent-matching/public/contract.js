export const SCHEMA_VERSION = 'orbis-pilot/0.1';
export const TAXONOMY_VERSION = 'orbis-matching/0.1';
export const NOTICE_VERSION = 'pilot-notice/1';

export const taxonomy = {
  role: ['frontend', 'backend', 'fullstack', 'app', 'data_ai', 'other'],
  employment: ['permanent', 'contract', 'intern', 'conversion_intern', 'other'],
  mode: ['onsite', 'hybrid', 'remote'],
  region: ['seoul', 'pangyo', 'gyeonggi', 'incheon', 'other'],
  skills: ['java', 'javascript', 'typescript', 'spring', 'nodejs', 'python', 'sql', 'react', 'docker', 'kotlin'],
  status: ['confirmed', 'unanswered', 'undecided', 'negotiable', 'no_preference',
    'not_applicable', 'declined', 'explicit_none', 'partial', 'conflict'],
};

const skillAliases = {
  'js': 'javascript', 'ts': 'typescript', 'spring boot': 'spring',
  'node.js': 'nodejs', 'node': 'nodejs', 'react.js': 'react',
};

export function normalizeSkill(input) {
  if (typeof input !== 'string') return null;
  const keyword = input.trim().toLowerCase();
  const skill = skillAliases[keyword] ?? keyword;
  return taxonomy.skills.includes(skill) ? skill : null;
}

export const confirmed = value => ({ status: 'confirmed', value });
export const unanswered = () => ({ status: 'unanswered' });
export const SHARE_FIELDS = {
  summary_share: ['roles', 'skills', 'experience_band'],
  identity_share: ['name', 'email'],
};
export const LABELS = {
  roles: '희망 직무', skills: '필수 요건에 맞는 기술', experience_band: '실무 경력 구간',
  name: '이름', email: '이메일',
  role: '직무', required_skills: '필수 기술', experience: '경력', employment: '고용형태',
  work_mode: '근무 방식', region: '근무 지역', start_date: '입사 가능일',
  compensation: '보상', exclusions: '제외 기업', duplicate: '중복 지원',
  pass: '충족', fail: '불충족', needs_confirmation: '확인 필요',
  eligible: '조건 충족', ineligible: '조건 불충족', pending: '대기',
  interested: '관심 있음', declined: '거절',
};
