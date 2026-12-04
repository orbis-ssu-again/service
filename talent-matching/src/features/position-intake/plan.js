// 협력 기업 공고 파일과 기존 등록 이력을 비교해 변경 계획을 만든다.
// 이 모듈은 아무것도 저장하지 않는다. 계획을 예약 배치에 적용하는 연결은 리드가 통합한다.
import { positionQuestions, disclosureNotes } from '../../../public/features/position-intake.js';
import { normalizePosting } from './normalize.js';

export const POSTINGS_FORMAT = 'orbis-partner-postings/0.1';
export const PLAN_FORMAT = 'orbis-intake-plan/0.1';
export const REGISTRY_FORMAT = 'orbis-intake-registry/0.1';

export const ACTION_LABELS = {
  new: '신규', update: '변경', close: '종료', duplicate: '중복', ignored: '제외', needs_info: '보완 필요',
};

export const emptyRegistry = () => ({ format: REGISTRY_FORMAT, organizations: {}, postings: {} });

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const lookup = (object, key) => Object.hasOwn(object, key) ? object[key] : null;
const postingKey = (organization, source) => organization.includes('/') || source.includes('/')
  ? JSON.stringify([encodeURIComponent(organization), encodeURIComponent(source)])
  : organization + '/' + source;

function stableJson(value) {
  if (Array.isArray(value)) return '[' + value.map(stableJson).join(',') + ']';
  if (!isObject(value)) return JSON.stringify(value);
  return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + stableJson(value[key])).join(',') + '}';
}

function changedFields(before, after) {
  return Object.keys(after).filter(key => stableJson(before?.[key]) !== stableJson(after[key]));
}

export class IntakeFileError extends Error {
  constructor(message, fields = []) {
    super(message);
    this.code = 'INVALID_POSTINGS_FILE';
    this.fields = fields;
  }
}

export function readPostingsFile(file) {
  const invalid = [];
  if (!isObject(file)) throw new IntakeFileError('공고 파일은 JSON 객체여야 합니다.');
  if (file.format !== POSTINGS_FORMAT) invalid.push('format');
  if (!isObject(file.organization) || typeof file.organization.source_id !== 'string' || !file.organization.source_id.trim()) {
    invalid.push('organization.source_id');
  }
  if (!Array.isArray(file.postings)) invalid.push('postings');
  else if (file.postings.length > 200) invalid.push('postings');
  if (invalid.length) throw new IntakeFileError('지원하는 공고 파일 형식(' + POSTINGS_FORMAT + ')이 아닙니다.', invalid);
  return file;
}

function readRegistry(registry) {
  if (registry === undefined || registry === null) return emptyRegistry();
  if (!isObject(registry) || registry.format !== REGISTRY_FORMAT || !isObject(registry.organizations) || !isObject(registry.postings)) {
    throw new IntakeFileError('등록 이력 파일 형식(' + REGISTRY_FORMAT + ')을 확인해주세요.', ['registry']);
  }
  return registry;
}

/**
 * @param {{ file: object, registry?: object, generatedAt?: string }} input
 */
export function planImport({ file, registry, generatedAt = new Date().toISOString() }) {
  readPostingsFile(file);
  const history = readRegistry(registry);
  const orgSource = file.organization.source_id.trim();
  const orgId = lookup(history.organizations, orgSource);
  const seen = new Set();
  const items = [];

  for (const posting of file.postings) {
    const normalized = normalizePosting(posting);
    const source = normalized.source_id;
    const key = postingKey(orgSource, source ?? '?');
    const stored = source && (lookup(history.postings, key) ?? lookup(history.postings, orgSource + '/' + source));
    const previous = stored && orgId && stored.org_id === orgId ? stored : null;
    const item = {
      key, source_id: normalized.source_id, title: normalized.fields?.title ?? String(posting?.title ?? ''),
      action: null, position_id: previous?.position_id ?? null, changed_fields: [],
      issues: [...normalized.issues], unknown_skills: normalized.unknown_skills,
      notes: disclosureNotes(normalized.fields).map(note => note.label),
      matching_stop: false, apply_state: null, fields: normalized.fields,
    };
    if (!orgId) item.issues.unshift('organization');

    if (normalized.source_id && seen.has(key)) {
      item.action = 'duplicate';
      item.reason = 'same_file';
      item.fields = null;
      item.issues = [];
      item.unknown_skills = [];
      item.notes = [];
    } else if (!normalized.fields) {
      item.action = 'needs_info';
    } else if (normalized.fields.status === 'closed') {
      if (previous && previous.status !== 'closed') {
        item.action = 'close';
        item.matching_stop = true;
        item.changed_fields = ['status'];
      } else {
        item.action = previous ? 'duplicate' : 'ignored';
        item.reason = previous ? 'already_closed' : 'closed_unregistered';
      }
    } else if (!previous) {
      item.action = 'new';
    } else {
      item.changed_fields = changedFields(previous.fields, normalized.fields);
      item.action = item.changed_fields.length ? 'update' : 'duplicate';
      if (item.action === 'duplicate') item.reason = 'unchanged';
    }

    if (normalized.source_id) seen.add(key);
    // 시작일 미정은 질문은 보여주되 확정을 막지 않는다.
    item.questions = positionQuestions(item.fields, item.issues.filter(issue => issue !== 'start_by'));
    item.needs_info = item.action !== 'duplicate' && item.action !== 'ignored' && item.issues.length > 0;
    // 확정을 막는 보완 항목이나 기업 연결 누락이 있으면 적용하지 않고 보완을 기다린다.
    if (['new', 'update', 'close'].includes(item.action)) {
      item.apply_state = item.questions.some(question => question.blocking) ? 'needs_info' : 'pending';
    }
    items.push(item);
  }

  const summary = Object.fromEntries(Object.keys(ACTION_LABELS).map(key => [key, 0]));
  for (const item of items) {
    summary[item.action] += 1;
    if (item.needs_info && item.action !== 'needs_info') summary.needs_info += 1;
  }
  return {
    format: PLAN_FORMAT, generated_at: generatedAt,
    organization: { source_id: orgSource, name: typeof file.organization.name === 'string' ? file.organization.name : null, org_id: orgId },
    summary, items,
  };
}

/**
 * 리드가 계획을 실제 포지션에 반영한 뒤 호출한다. applied는 key → position_id(신규 생성 결과) 맵이다.
 * 적용 대기(pending) 항목만 이력에 기록하고, 원래 이력 객체는 바꾸지 않는다.
 */
export function applyPlan(registry, plan, applied = {}) {
  const next = structuredClone(readRegistry(registry));
  if (plan.organization.org_id) Object.defineProperty(next.organizations, plan.organization.source_id, {
    value: plan.organization.org_id, enumerable: true, writable: true, configurable: true,
  });
  for (const item of plan.items) {
    if (item.apply_state !== 'pending') continue;
    const positionId = item.position_id ?? applied[item.key];
    if (!positionId) continue;
    next.postings[item.key] = {
      position_id: positionId, org_id: plan.organization.org_id,
      status: item.fields.status, fields: item.fields, applied_at: plan.generated_at,
    };
  }
  return next;
}
