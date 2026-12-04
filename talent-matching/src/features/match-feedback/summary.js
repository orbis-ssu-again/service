import { OBSERVATION_DAYS, REPORT_ROLES } from '../../../public/feedback-contract.js';
import { validate } from '../../core/errors.js';
import { contextKey, CRITERIA_VERSION } from './events.js';
import { exampleFeedback } from './example.js';

export const DAY = 86_400_000;

function mutualInterest(events) {
  const sides = new Set();
  for (const event of events) {
    if (event.type === 'interested') sides.add(event.reported_by);
    if (event.type === 'declined') sides.delete(event.reported_by);
    if (sides.has('candidate') && sides.has('company')) return true;
  }
  return false;
}

function counts(criteria_version) {
  return { criteria_version, observed_pairs: 0, watching_pairs: 0, delivery_pending: 0, mutual_interest: 0,
    interviews: 0, starts: 0, no_reply: 0, delivery_failed: 0, hiring_stopped: 0, fit_reasons: {} };
}

export function summarizeFeedback({ proposals, events, role, start, end, observationDays, criteriaVersions = [] }) {
  const duration = observationDays * DAY;
  const rows = new Map(criteriaVersions.map(version => [version, counts(version)]));
  const eventIndex = new Map();
  for (const event of events) {
    const key = contextKey(event);
    if (!eventIndex.has(key)) eventIndex.set(key, []);
    eventIndex.get(key).push(event);
  }
  const firstProposals = new Map();
  for (const proposal of proposals) {
    if (proposal.role !== role) continue;
    const key = JSON.stringify([proposal.candidate_id, proposal.position_id]);
    const first = firstProposals.get(key);
    if (!first || proposal.sent_at < first.sent_at) firstProposals.set(key, proposal);
  }

  for (const proposal of firstProposals.values()) {
    const sent = Date.parse(proposal.sent_at);
    if (sent < start || sent > end) continue;
    const version = proposal.criteria_version;
    if (!rows.has(version)) rows.set(version, counts(version));
    const row = rows.get(version);
    const bothDelivered = Math.max(Date.parse(proposal.delivered_at.candidate), Date.parse(proposal.delivered_at.company));
    const cutoff = (Number.isFinite(bothDelivered) ? bothDelivered : sent) + duration;
    const relevant = (eventIndex.get(contextKey(proposal)) ?? []).filter(({ occurred_at }) => {
      const at = Date.parse(occurred_at);
      return at >= sent && at <= Math.min(end, cutoff);
    });
    const types = new Set(relevant.map(event => event.type));
    if (types.has('delivery_failed')) row.delivery_failed += 1;
    if (types.has('no_reply')) row.no_reply += 1;
    if (types.has('hiring_stopped')) row.hiring_stopped += 1;
    if (types.has('delivery_failed')) continue;
    if (!Number.isFinite(bothDelivered) || bothDelivered > end) {
      row.delivery_pending += 1;
      continue;
    }
    if (cutoff > end) {
      row.watching_pairs += 1;
      continue;
    }
    const observed = relevant.filter(event => Date.parse(event.occurred_at) >= bothDelivered)
      .sort((a, b) => a.occurred_at.localeCompare(b.occurred_at) || a.recorded_at?.localeCompare(b.recorded_at) || 0);
    const observedTypes = new Set(observed.map(event => event.type));
    row.observed_pairs += 1;
    if (mutualInterest(observed)) row.mutual_interest += 1;
    if (observedTypes.has('interview_held')) row.interviews += 1;
    if (observedTypes.has('started_work')) row.starts += 1;
    const reasons = new Set(observed.filter(event => event.signal === 'fit_reason').map(event => event.reason));
    for (const reason of reasons) row.fit_reasons[reason] = (row.fit_reasons[reason] ?? 0) + 1;
  }
  return [...rows.values()].sort((a, b) => a.criteria_version.localeCompare(b.criteria_version))
    .map(row => ({ ...row, interview_rate: row.observed_pairs ? row.interviews / row.observed_pairs : null }));
}

export function feedbackSummary(state, { role = 'backend', observation_days = 14, dataset = 'live' }, time) {
  validate(typeof role === 'string' && Object.hasOwn(REPORT_ROLES, role), '비교할 직무를 선택해주세요.');
  validate(OBSERVATION_DAYS.includes(observation_days), '지원하는 관찰 기간을 선택해주세요.');
  validate(['live', 'example'].includes(dataset), '성과 데이터 범위를 선택해주세요.');
  const start = time - 60 * DAY;
  const input = dataset === 'example' ? exampleFeedback(time) : {
    proposals: Object.values(state.automation?.deliveries ?? {}).flatMap(delivery => delivery.feedback_context ?? []),
    events: Object.values(state.match_feedback ?? {}),
    criteriaVersions: [CRITERIA_VERSION],
  };
  return {
    role, dataset, observation_days, ...(state.pilot && { pilot: true }),
    cohort_start: new Date(start).toISOString().slice(0, 10),
    cohort_end: new Date(time).toISOString().slice(0, 10),
    rows: summarizeFeedback({ ...input, role, start, end: time, observationDays: observation_days }),
  };
}
