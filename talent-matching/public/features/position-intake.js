// 팀원 2 공통 규칙. 기업 화면(company.js)과 공고 가져오기(src/features/position-intake)가 함께 쓴다.
// 값은 contract.js의 공통 코드로만 저장하고, 한국어 표기는 입력을 해석할 때만 사용한다.
import { taxonomy } from '../contract.js';

export const CHOICE_LABELS = {
  role: { frontend: '프론트엔드', backend: '백엔드', fullstack: '풀스택', app: '앱', data_ai: '데이터·AI', other: '기타' },
  employment: { permanent: '정규직', contract: '계약직', intern: '인턴', conversion_intern: '채용연계형 인턴', other: '기타' },
  mode: { onsite: '출근', hybrid: '하이브리드', remote: '완전 재택' },
  region: { seoul: '서울', pangyo: '판교', gyeonggi: '경기', incheon: '인천', other: '기타' },
};

const ALIASES = {
  role: {
    '프론트': 'frontend', '프론트엔드': 'frontend', 'fe': 'frontend',
    '백엔드': 'backend', '서버': 'backend', 'be': 'backend',
    '풀스택': 'fullstack', '앱': 'app', '모바일': 'app',
    '데이터': 'data_ai', 'ai': 'data_ai', '데이터·ai': 'data_ai', '데이터/ai': 'data_ai',
  },
  employment: {
    '정규직': 'permanent', 'full-time': 'permanent', 'ft': 'permanent',
    '계약직': 'contract', '인턴': 'intern',
    '채용연계형 인턴': 'conversion_intern', '전환형 인턴': 'conversion_intern',
  },
  mode: {
    '출근': 'onsite', '상주': 'onsite', 'office': 'onsite',
    '하이브리드': 'hybrid', '혼합': 'hybrid',
    '재택': 'remote', '완전 재택': 'remote', '원격': 'remote',
  },
  region: { '서울': 'seoul', '판교': 'pangyo', '경기': 'gyeonggi', '인천': 'incheon' },
};

const TAXONOMY_KEY = { role: 'role', employment: 'employment', mode: 'mode', region: 'region' };

// 공통 코드나 승인된 별칭이면 코드를, 그 밖의 값은 null을 돌려준다. 'other'는 사람이 확인해야 하므로 별칭으로 만들지 않는다.
export function normalizeChoice(kind, input) {
  if (typeof input !== 'string') return null;
  const keyword = input.trim().toLowerCase();
  if (!keyword) return null;
  const code = ALIASES[kind]?.[keyword] ?? keyword;
  return taxonomy[TAXONOMY_KEY[kind]].includes(code) ? code : null;
}

function isCalendarDate(text) {
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && Number.isFinite(Date.parse(text))
    && new Date(text).toISOString().slice(0, 10) === text;
}

// 정확한 날짜만 확정한다. '내년 초'처럼 범위가 불분명한 표현은 추정하지 않고 미정으로 둔다.
export function parseStartDate(input) {
  if (input === undefined || input === null) return { status: 'unanswered' };
  const text = String(input).trim();
  if (!text) return { status: 'unanswered' };
  if (/^(협의|협의 가능)$/.test(text)) return { status: 'negotiable' };
  return isCalendarDate(text) ? { status: 'confirmed', value: text } : { status: 'undecided' };
}

// 정수 연수만 개월로 바꾼다. 소수·음수·역전된 범위는 확정하지 않는다.
export function experienceFromYears(years) {
  if (!years || typeof years !== 'object') return null;
  const { min, max } = years;
  if (!Number.isInteger(min) || !Number.isInteger(max) || min < 0 || max > 60 || min > max) return null;
  return { min: min * 12, max: max * 12 };
}

const QUESTIONS = {
  source_id: '공고마다 협력 기업이 쓰는 고유 식별자(source_id)가 필요합니다.',
  status: '지금 채용 중인 공고인가요, 마감된 공고인가요?',
  organization: '어느 기업의 공고인지 확인이 필요합니다. 등록된 기업과 연결한 뒤 다시 가져와주세요.',
  title: '포지션 이름을 알려주세요.',
  duties: '입사하면 주로 맡을 업무를 알려주세요.',
  review_duties: '성별·나이 같은 조건은 추천 기준에 넣을 수 없습니다. 해당 표현을 빼고 업무 중심으로 적어주세요.',
  role: '어떤 직무인가요? (프론트엔드 · 백엔드 · 풀스택 · 앱 · 데이터·AI)',
  required_skills: '꼭 필요한 기술을 알려주세요. 없다면 "필수 기술 없음"을 선택해주세요.',
  unknown_skills: '공통 기술 목록에 없는 기술명이 있습니다. 정확한 기술명을 확인하거나 목록 추가를 요청해주세요.',
  experience_months: '원하는 실무 경력 범위를 연 단위로 알려주세요. ORBIS는 3년(36개월) 이하 포지션을 다룹니다.',
  employment: '고용 형태를 선택해주세요. (정규직 · 계약직 · 인턴 · 채용연계형 인턴)',
  work_mode: '근무 방식을 선택해주세요. (출근 · 하이브리드 · 완전 재택)',
  region: '근무 지역을 선택해주세요.',
  start_by: '입사 시작 시기를 날짜(YYYY-MM-DD)로 알려주세요. 아직 정하지 않았다면 미정으로 둡니다.',
  compensation: '보상을 공개하기로 하셨다면 연봉 범위(연 단위, 세전)를 알려주세요.',
};

// 확정을 막는 항목(confirmation_issues)과 확정은 가능하지만 확인하면 좋은 항목(시작일 미정)을 나눠 질문으로 만든다.
export function positionQuestions(fields, issues = []) {
  const keys = [...issues];
  if (fields && fields.status !== 'closed' && fields.start_by?.status === 'undecided') keys.push('start_by');
  return [...new Set(keys)].map(field => ({
    field,
    blocking: issues.includes(field),
    question: QUESTIONS[field] ?? field + ' 항목을 확인해주세요.',
  }));
}

// 확정 여부와 별개로 화면·미리보기에서 따로 보여줄 상태.
export function disclosureNotes(fields) {
  if (!fields) return [];
  const notes = [];
  if (!fields.compensation_public) notes.push({ key: 'compensation_private', label: '보상 미공개' });
  if (fields.compensation_negotiable?.status !== 'confirmed') notes.push({ key: 'negotiable_unknown', label: '보상 협의 여부 미확인' });
  return notes;
}
