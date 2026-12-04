import { NOTICE_VERSION, SCHEMA_VERSION, confirmed, normalizeSkill } from '../../../public/contract.js';
import { ApiError } from '../../core/errors.js';
import { emptyProfile } from '../../core/fixtures.js';
import { confirmationIssues, isObject, validateFields, writableFields } from '../../core/records.js';

export const EXPORT_FORMAT = 'orbis-recruiting-candidates/0.1';

function sourceRef(value) {
  return typeof value === 'string' && value.trim().length <= 160 && value.trim() ? value.trim() : null;
}

function normalize(raw) {
  const input = isObject(raw) ? raw : {};
  const defaults = emptyProfile();
  const fields = { ...defaults };
  const invalid = new Set();
  fields.intent = input.intent ?? defaults.intent;

  const values = {
    roles: typeof input.role === 'string' ? [input.role] : input.role,
    skills: input.skills,
    experience_months: input.experience_months,
    work_modes: input.work_modes,
    employment: input.employment,
    regions: input.regions,
    available_from: input.available_from,
    excluded_org_ids: input.excluded_org_ids,
    prior_position_ids: input.prior_position_ids,
  };
  for (const [key, value] of Object.entries(values)) {
    if (value == null) continue;
    if (key === 'available_from' && ['미정', 'undecided'].includes(value)) {
      fields[key] = { status: 'undecided' };
    } else if (['excluded_org_ids', 'prior_position_ids'].includes(key) && Array.isArray(value) && !value.length) {
      fields[key] = { status: 'explicit_none' };
    } else {
      fields[key] = confirmed(value);
    }
  }

  if (Array.isArray(input.skills)) {
    const skills = input.skills.map(normalizeSkill);
    if (skills.includes(null)) {
      fields.skills = { status: 'partial' };
      invalid.add('skills');
    } else {
      fields.skills = confirmed([...new Set(skills)]);
    }
  }
  if (input.evidence != null) fields.evidence = input.evidence;

  let canonical;
  for (;;) {
    try {
      canonical = writableFields(validateFields('candidate', fields));
      break;
    } catch (error) {
      if (!(error instanceof ApiError) || !error.details?.fields?.length) throw error;
      for (const key of error.details.fields) {
        invalid.add(key);
        fields[key] = defaults[key];
      }
    }
  }

  const ref = sourceRef(input.source_ref);
  const followUp = confirmationIssues('candidate', canonical);
  if (canonical.intent === 'undecided') {
    followUp.push(...confirmationIssues('candidate', { ...canonical, intent: 'active' }));
  }
  return {
    source_ref: ref,
    fields: canonical,
    invalid: [...invalid],
    followUp,
  };
}

export function normalizeCandidateInput(input) {
  const item = normalize(input);
  return {
    source_ref: item.source_ref,
    fields: item.fields,
    issues: [...new Set([
      ...(item.source_ref === null ? ['source_ref'] : []), ...item.invalid, ...item.followUp,
    ])],
  };
}

const consentStatus = (value, currentNotice) => value === false ? 'declined'
  : value === true && currentNotice ? 'granted' : 'unverified';

export function previewCandidateImport(file, history = { processed_source_refs: [] }) {
  if (!isObject(file) || file.format !== EXPORT_FORMAT || !Array.isArray(file.records)) {
    throw new Error('지원하는 모집 채널 JSON 형식은 ' + EXPORT_FORMAT + '입니다.');
  }
  if (!isObject(history) || !Array.isArray(history.processed_source_refs)
    || history.processed_source_refs.some(ref => sourceRef(ref) === null)) {
    throw new Error('처리 이력의 processed_source_refs에는 출처 참조 문자열이 필요합니다.');
  }

  const processed = new Set(history.processed_source_refs.map(sourceRef));
  const counts = new Map();
  for (const input of file.records) {
    const ref = sourceRef(input?.source_ref);
    if (ref !== null) counts.set(ref, (counts.get(ref) ?? 0) + 1);
  }

  const result = { schema_version: SCHEMA_VERSION, ready: [], needs_review: [], duplicates: [] };
  const currentNotice = file.notice_version === NOTICE_VERSION;
  for (const [index, input] of file.records.entries()) {
    const { source_ref, fields, invalid, followUp } = normalize(input);
    const schemaValid = invalid.length === 0;
    const issues = [...invalid, ...followUp];
    const selfConfirmed = input?.self_confirmed === true;
    const collection = consentStatus(input?.collection_consent, currentNotice);
    const internalMatch = consentStatus(input?.internal_match_consent, currentNotice);
    if (source_ref === null) issues.push('source_ref');
    if (fields.intent !== 'active') issues.push('intent');
    if (!selfConfirmed) issues.push('self_confirmed');
    if (collection !== 'granted') issues.push('collection_consent');
    if (internalMatch !== 'granted') issues.push('internal_match_consent');

    if (processed.has(source_ref)) issues.push('duplicate_history');
    if (counts.get(source_ref) > 1) issues.push('duplicate_file');
    const duplicate = issues.includes('duplicate_history') || issues.includes('duplicate_file');
    const group = duplicate ? 'duplicates' : issues.length ? 'needs_review' : 'ready';
    result[group].push({
      source_ref, fields, issues: [...new Set(issues)], row: index + 1,
      validation: { schema: schemaValid ? 'valid' : 'invalid', schema_issues: invalid, profile_issues: followUp },
      self_confirmation: selfConfirmed ? 'confirmed' : 'unverified',
      consents: { collection, internal_match: internalMatch, notice_version: currentNotice ? NOTICE_VERSION : null },
    });
  }
  return result;
}
