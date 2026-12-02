import { normalizeSkill, taxonomy } from '../../public/contract.js';
import { ApiError, validate } from './errors.js';

export const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export const identifier = value => typeof value === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(value);
const shortText = value => typeof value === 'string' && value.trim().length <= 160;
const longText = value => typeof value === 'string' && value.trim().length <= 1500;
const oneOf = list => value => list.includes(value);
const integer = (min, max) => value => Number.isInteger(value) && value >= min && value <= max;
const many = check => value => Array.isArray(value) && value.length <= 30
  && value.every(check) && new Set(value).size === value.length;
const range = check => value => isObject(value) && Object.keys(value).length === 2
  && check(value.min) && check(value.max) && value.min <= value.max;
const skills = many(value => normalizeSkill(value) !== null);
const date = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const salary = range(integer(1, 1000000000));
const explicitCheck = value => isObject(value) &&
  validateShape(value, { id: identifier, skills, description: longText });

function testField(rule, value) {
  return typeof rule === 'function' ? rule(value) : validateShape(value, rule);
}

function validateShape(value, schema) {
  return isObject(value) && Object.keys(value).length === Object.keys(schema).length &&
    Object.entries(schema).every(([field, rule]) => Object.hasOwn(value, field) && testField(rule, value[field]));
}

const condition = check => value => {
  if (!isObject(value) || !taxonomy.status.includes(value.status)) return false;
  if (value.status === 'confirmed') return Object.keys(value).length === 2 && check(value.value);
  return Object.keys(value).length === 1;
};

const schema = {
  candidate: {
    intent: oneOf(['active', 'inactive', 'undecided']), roles: condition(many(oneOf(taxonomy.role))),
    skills: condition(skills), preferred_skills: skills, experience_months: condition(integer(0, 720)),
    employment: condition(many(oneOf(taxonomy.employment))), work_modes: condition(many(oneOf(taxonomy.mode))),
    regions: condition(many(oneOf(taxonomy.region))), available_from: condition(date),
    compensation: condition(salary), excluded_org_ids: condition(many(identifier)),
    prior_position_ids: condition(many(identifier)),
    evidence: value => Array.isArray(value) && value.length <= 10 && value.every(explicitCheck)
      && new Set(value.map(item => item.id)).size === value.length,
  },
  position: {
    status: oneOf(['open', 'closed']), title: shortText, duties: longText, role: condition(oneOf(taxonomy.role)),
    required_skills: condition(skills), preferred_skills: skills, experience_months: condition(range(integer(0, 720))),
    employment: condition(oneOf(taxonomy.employment)), work_mode: condition(oneOf(taxonomy.mode)),
    region: condition(oneOf(taxonomy.region)), start_by: condition(date), compensation: condition(salary),
    compensation_public: value => typeof value === 'boolean', compensation_negotiable: condition(value => typeof value === 'boolean'),
  },
};

function normalizedSkills(values, label) {
  const normalized = values.map(normalizeSkill);
  validate(normalized.length === new Set(normalized).size, '같은 기술이 중복되었습니다.', { fields: [label] });
  return normalized;
}

export function validateFields(kind, fields) {
  validate(isObject(fields), 'fields 객체가 필요합니다.');
  const rules = schema[kind];
  const unknown = Object.keys(fields).filter(key => !Object.hasOwn(rules, key));
  const invalid = Object.entries(rules).filter(([key, rule]) => !testField(rule, fields[key])).map(([key]) => key);
  validate(unknown.length + invalid.length === 0, '정해진 입력 형식으로 확인해주세요.', { fields: [...unknown, ...invalid] });
  const result = structuredClone(fields);
  for (const key of ['skills', 'required_skills']) {
    if (result[key]?.status === 'confirmed') result[key].value = normalizedSkills(result[key].value, key);
  }
  result.preferred_skills = normalizedSkills(result.preferred_skills, 'preferred_skills');
  if (kind === 'candidate') {
    result.evidence = result.evidence.map(item => ({
      ...item, skills: normalizedSkills(item.skills, 'evidence'), source: 'self_reported',
    }));
  }
  return result;
}

export function writableFields(fields) {
  if (!fields.evidence) return fields;
  return {
    ...fields,
    evidence: fields.evidence.map(({ id, skills, description }) => ({ id, skills, description })),
  };
}

export function confirmationIssues(kind, fields) {
  if (kind === 'candidate') {
    const issues = [];
    if (fields.intent === 'undecided') issues.push('intent');
    if (fields.intent !== 'active') return issues;
    if (fields.roles.status !== 'confirmed' || !fields.roles.value.length || fields.roles.value.includes('other')) issues.push('roles');
    if (fields.experience_months.status !== 'confirmed' || fields.experience_months.value > 36) issues.push('experience_months');
    const used = fields.skills.status === 'confirmed' ? fields.skills.value : [];
    if (fields.preferred_skills.some(skill => !used.includes(skill))) issues.push('preferred_skills');
    if (!['explicit_none', 'confirmed'].includes(fields.excluded_org_ids.status)) issues.push('excluded_org_ids');
    if (!['explicit_none', 'confirmed'].includes(fields.prior_position_ids.status)) issues.push('prior_position_ids');
    return issues;
  }
  if (fields.status === 'closed') return [];
  const issues = [];
  if (!fields.title.trim()) issues.push('title');
  if (!fields.duties.trim()) issues.push('duties');
  if (/(남자만|여자만|남성만|여성만|성별\s*제한|나이\s*제한)/u.test(fields.title + ' ' + fields.duties)) issues.push('review_duties');
  for (const key of ['role', 'experience_months', 'employment', 'work_mode']) {
    if (fields[key].status !== 'confirmed' || fields[key].value === 'other') issues.push(key);
  }
  if (!['confirmed', 'explicit_none'].includes(fields.required_skills.status)) issues.push('required_skills');
  if (fields.experience_months.status === 'confirmed' && fields.experience_months.value.max > 36) issues.push('experience_months');
  if (fields.work_mode.value !== 'remote' && (fields.region.status !== 'confirmed' || fields.region.value === 'other')) issues.push('region');
  if (fields.compensation_public && fields.compensation.status !== 'confirmed') issues.push('compensation');
  return [...new Set(issues)];
}

export function requireVersion(record, version) {
  if (record.version !== version) throw new ApiError('STALE_VERSION', 409, '최신 버전을 다시 불러와주세요.');
}

export function isConfirmed(record) {
  return record.confirmed_version === record.version;
}
