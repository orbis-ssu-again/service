import { randomUUID } from 'node:crypto';
import { FEEDBACK_REASONS, FEEDBACK_REPORTERS, FEEDBACK_TYPES, PARTICIPANT_RESPONSES } from '../../../public/feedback-contract.js';
import { validate } from '../../core/errors.js';
import { identifier } from '../../core/records.js';

export const CRITERIA_VERSION = 'baseline-1';

export const matchContext = pair => ({
  match_id: pair.id,
  candidate_version: pair.candidate_version,
  position_version: pair.position_version,
  criteria_version: pair.criteria_version ?? CRITERIA_VERSION,
});

export const contextKey = ({ match_id, candidate_version, position_version, criteria_version }) =>
  JSON.stringify([match_id, candidate_version, position_version, criteria_version]);

function utcInstant(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return null;
  const canonical = new Date(time).toISOString();
  return canonical === value || canonical.replace('.000Z', 'Z') === value ? canonical : null;
}

export function normalizeMatchFeedback(context = {}, result = {}) {
  const { match_id, candidate_version, position_version, criteria_version } = context;
  const { type, reported_by } = result;
  const reason = result.reason ?? (type === 'declined' ? 'unknown' : null);
  const occurred_at = utcInstant(result.occurred_at);
  const response = PARTICIPANT_RESPONSES.includes(type);
  const validFields = {
    match_id: typeof match_id === 'string' && /^[a-z0-9-]{1,80}$/.test(match_id),
    candidate_version: Number.isSafeInteger(candidate_version) && candidate_version > 0,
    position_version: Number.isSafeInteger(position_version) && position_version > 0,
    criteria_version: identifier(criteria_version),
    type: typeof type === 'string' && Object.hasOwn(FEEDBACK_TYPES, type),
    reported_by: typeof reported_by === 'string' && (response
      ? ['candidate', 'company'].includes(reported_by) : Object.hasOwn(FEEDBACK_REPORTERS, reported_by)),
    reason: type === 'declined' ? typeof reason === 'string' && Object.hasOwn(FEEDBACK_REASONS, reason) : reason === null,
    occurred_at: Boolean(occurred_at),
  };
  const issues = Object.keys(validFields).filter(key => !validFields[key]);
  if (issues.length) return { event: null, issues };
  const signals = {
    interested: 'interest',
    declined: reason === 'unknown' ? 'unknown' : 'fit_reason',
    no_reply: 'outreach_only',
    delivery_failed: 'outreach_only',
    interview_held: 'positive_outcome',
    started_work: 'positive_outcome',
    hiring_stopped: 'process_only',
  };
  return {
    event: { match_id, candidate_version, position_version, criteria_version, type, reported_by, reason, occurred_at,
      signal: signals[type] ?? 'process_only' },
    issues,
  };
}

export function recordFeedback(state, pair, result, actor, time) {
  const { event, issues } = normalizeMatchFeedback(matchContext(pair), result);
  validate(event, '피드백 유형, 보고 주체와 발생 시각을 확인해주세요.', { fields: issues });
  validate(Date.parse(event.occurred_at) <= time, '발생 시각은 현재 시각 이전이어야 합니다.', { fields: ['occurred_at'] });
  const events = state.match_feedback ??= {};
  const key = JSON.stringify([contextKey(event), event.type, event.reported_by, event.reason, event.occurred_at]);
  if (Object.hasOwn(events, key)) return { event: events[key], duplicate: true };
  const entry = { ...event, id: randomUUID(), recorded_by: actor.id, recorded_at: new Date(time).toISOString() };
  events[key] = entry;
  return { event: entry, duplicate: false };
}

export function feedbackTimeline(state, pair) {
  return Object.values(state.match_feedback ?? {}).filter(event => event.match_id === pair.id)
    .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at) || b.recorded_at.localeCompare(a.recorded_at));
}
