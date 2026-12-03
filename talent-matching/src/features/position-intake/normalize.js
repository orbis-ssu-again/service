// 협력 기업 공고 한 건을 공통 포지션 필드로 바꾼다. 서버 없이 호출할 수 있는 순수 함수다.
import { confirmed, normalizeSkill, unanswered } from '../../../public/contract.js';
import {
  experienceFromYears, normalizeChoice, parseStartDate,
} from '../../../public/features/position-intake.js';
import { emptyPosition } from '../../core/fixtures.js';
import { confirmationIssues, validateFields } from '../../core/records.js';

const STATUS = { open: 'open', closed: 'closed', '채용중': 'open', '채용 중': 'open', '마감': 'closed', '채용 종료': 'closed' };

function text(value, limit) {
  if (typeof value !== 'string') return { value: '', ok: value === undefined };
  const trimmed = value.trim();
  return trimmed.length <= limit ? { value: trimmed, ok: true } : { value: trimmed.slice(0, limit), ok: false };
}

function choice(kind, input) {
  const code = normalizeChoice(kind, input);
  return code ? confirmed(code) : unanswered();
}

function skillList(values) {
  if (!Array.isArray(values)) return { known: null, unknown: [] };
  const known = [];
  const unknown = [];
  for (const value of values) {
    const skill = normalizeSkill(value);
    if (skill === null) unknown.push(String(value));
    else if (!known.includes(skill)) known.push(skill);
  }
  return { known, unknown };
}

function compensation(input) {
  const result = { compensation: unanswered(), compensation_public: false, compensation_negotiable: unanswered() };
  if (!input || typeof input !== 'object') return { ...result, issues: [] };
  const issues = [];
  if (typeof input.negotiable === 'boolean') result.compensation_negotiable = confirmed(input.negotiable);
  if (input.public === true) {
    result.compensation_public = true;
    // 연 단위 세전 KRW 정수 범위만 확정한다(records.js 보상 형식과 같은 한도).
    const valid = Number.isInteger(input.min) && Number.isInteger(input.max) && input.min > 0
      && input.min <= input.max && input.max <= 1_000_000_000;
    if (valid) result.compensation = confirmed({ min: input.min, max: input.max });
    else issues.push('compensation');
  } else if (input.public === false) {
    // 기업이 비공개를 고른 경우 액수를 다시 묻지 않는다.
    result.compensation = { status: 'declined' };
  }
  return { ...result, issues };
}

/**
 * @param {object} posting 협력 기업 공고 JSON의 postings[] 항목
 * @returns {{ source_id: string|null, fields: object|null, issues: string[], unknown_skills: string[] }}
 */
export function normalizePosting(posting) {
  const sourceId = typeof posting?.source_id === 'string' && posting.source_id.trim() ? posting.source_id.trim() : null;
  const status = STATUS[String(posting?.status ?? '').trim().toLowerCase()] ?? STATUS[String(posting?.status ?? '').trim()];
  if (!sourceId || !status) {
    return { source_id: sourceId, fields: null, issues: [!sourceId && 'source_id', !status && 'status'].filter(Boolean), unknown_skills: [] };
  }

  const issues = [];
  const fields = emptyPosition();
  fields.status = status;

  const title = text(posting.title, 160);
  const duties = text(posting.duties, 1500);
  fields.title = title.value;
  fields.duties = duties.value;
  if (!title.ok) issues.push('title');
  if (!duties.ok) issues.push('duties');

  fields.role = choice('role', posting.role);
  fields.employment = choice('employment', posting.employment);
  fields.work_mode = choice('mode', posting.work_mode);
  fields.region = choice('region', posting.region);

  const required = skillList(posting.required_skills);
  const preferred = skillList(posting.preferred_skills);
  if (posting.required_skills_none === true) fields.required_skills = { status: 'explicit_none' };
  else if (required.known?.length) fields.required_skills = confirmed(required.known);
  fields.preferred_skills = (preferred.known ?? []).filter(skill => !fields.required_skills.value?.includes(skill));
  // 사전에 없는 기술명은 조용히 버리지 않고 확인 대상으로 남긴다.
  if (required.unknown.length || preferred.unknown.length) issues.push('unknown_skills');

  const months = experienceFromYears(posting.experience_years);
  if (months) fields.experience_months = confirmed(months);
  else if (posting.experience_years !== undefined) issues.push('experience_months');

  fields.start_by = parseStartDate(posting.start_by);

  const pay = compensation(posting.compensation);
  fields.compensation = pay.compensation;
  fields.compensation_public = pay.compensation_public;
  fields.compensation_negotiable = pay.compensation_negotiable;
  issues.push(...pay.issues);

  const clean = validateFields('position', fields);
  const all = [...issues, ...confirmationIssues('position', clean)];
  if (status === 'open' && clean.start_by.status === 'undecided') all.push('start_by');
  return {
    source_id: sourceId,
    fields: clean,
    issues: [...new Set(all)],
    unknown_skills: [...required.unknown, ...preferred.unknown],
  };
}
