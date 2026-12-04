import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { NOTICE_VERSION } from '../public/contract.js';
import { createService } from '../src/core/service.js';
import { normalizeMatchFeedback } from '../src/features/match-feedback/events.js';
import { DAY, feedbackSummary, summarizeFeedback } from '../src/features/match-feedback/summary.js';

const baseTime = Date.parse('2026-10-01T00:00:00Z');
const at = days => new Date(baseTime + days * DAY).toISOString();
const context = { match_id: '5-demo', candidate_version: 1, position_version: 1, criteria_version: 'baseline-1' };

function result(type, days, reported_by = 'operator', reason) {
  return { type, occurred_at: at(days), reported_by, reason };
}

test('피드백은 보고 주체와 시각 및 직무 관련 거절 코드만 허용한다', () => {
  const normalized = normalizeMatchFeedback(context, result('declined', 0, 'candidate', 'compensation_mismatch'));
  assert.deepEqual(normalized, { event: { ...context, type: 'declined', reported_by: 'candidate',
    reason: 'compensation_mismatch', occurred_at: at(0), signal: 'fit_reason' }, issues: [] });
  assert.equal(normalizeMatchFeedback(context, result('declined', 0, 'company')).event.signal, 'unknown');
  for (const type of ['no_reply', 'delivery_failed']) {
    const { event } = normalizeMatchFeedback(context, result(type, 1));
    assert.equal(event.signal, 'outreach_only');
    assert.equal(event.reason, null);
  }
  assert.equal(normalizeMatchFeedback(context, result('hiring_stopped', 0)).event.signal, 'process_only');
  assert.deepEqual(normalizeMatchFeedback(context, result('interested', 0)).issues, ['reported_by']);
  assert.deepEqual(normalizeMatchFeedback(context, result('delivery_failed', 0, 'operator', 'skill_mismatch')).issues, ['reason']);
  assert.deepEqual(normalizeMatchFeedback(context, { ...result('interview_held', 0), occurred_at: '2026-02-30T00:00:00Z' }).issues,
    ['occurred_at']);
  assert.deepEqual(normalizeMatchFeedback({ ...context, criteria_version: undefined }, result('interview_held', 0)).issues,
    ['criteria_version']);
});

test('같은 직무·관찰 기간에서 합성 A/B를 비교하고 전달 실패와 거절 원인을 분리한다', () => {
  const query = { dataset: 'example', role: 'backend', observation_days: 14 };
  const [a, b] = feedbackSummary({}, query, baseTime).rows;
  assert.deepEqual([a.observed_pairs, a.mutual_interest, a.interviews, a.starts, a.interview_rate], [3, 1, 1, 0, 1 / 3]);
  assert.deepEqual([b.observed_pairs, b.mutual_interest, b.interviews, b.starts, b.interview_rate], [3, 2, 2, 1, 2 / 3]);
  assert.deepEqual(a.fit_reasons, { compensation_mismatch: 1 });
  assert.deepEqual(b.fit_reasons, {});
  assert.equal(a.no_reply, 1);
  assert.equal(b.delivery_failed, 1);
  assert.equal(b.hiring_stopped, 1);
  assert.equal(b.watching_pairs, 1);
  assert.ok(feedbackSummary({}, { ...query, role: 'frontend' }, baseTime).rows.every(row => row.interview_rate === null));
});

test('한 쌍은 첫 기준 버전에서 한 번만 집계하며 관찰 기간 바깥과 다른 버전의 결과를 제외한다', () => {
  const first = { ...context, candidate_id: 'cand', position_id: 'job', role: 'backend', sent_at: at(0),
    delivered_at: { candidate: at(0), company: at(1) } };
  const reproposal = { ...first, position_version: 2, criteria_version: 'baseline-2', sent_at: at(2),
    delivered_at: { candidate: at(2), company: at(2) } };
  const normalize = (proposal, input) => normalizeMatchFeedback(proposal, input).event;
  const windows = { role: 'backend', start: baseTime, end: baseTime + 30 * DAY, observationDays: 14 };
  const observed = proposals => summarizeFeedback({
    proposals, ...windows, criteriaVersions: ['baseline-1', 'baseline-2'], events: [
      normalize(first, result('interview_held', 0)), // Before both sides received the proposal.
      normalize(first, result('interview_scheduled', 7)),
      normalize(first, result('interview_held', 16)), // After 14 full days from the later delivery.
      normalize(reproposal, result('interview_held', 7)),
      normalize(first, result('interested', 1, 'candidate')),
      normalize(first, result('declined', 2, 'candidate')),
      normalize(first, result('interested', 3, 'company')),
    ],
  });
  const [a, b] = observed([reproposal, first, first]);
  assert.deepEqual([a.observed_pairs, a.interviews, a.mutual_interest, a.interview_rate], [1, 0, 0, 0]);
  assert.deepEqual([b.observed_pairs, b.interview_rate], [0, null]);
});

test('배치 제안, 결과 이력, 버전 변경, 대시보드 면접률까지 같은 저장 데이터를 사용한다', () => {
  let time = baseTime;
  let snapshot;
  const app = createService({ clock: () => time, persist: state => { snapshot = structuredClone(state); } });
  const ops = app.actor('ops');
  const candidate = app.actor('candidate-1');
  const other = app.actor('org-b');
  const write = (who, operation, args, operation_id = randomUUID()) => app.run(operation, who, { ...args, operation_id });
  write(ops, 'batch.run', { kind: 'collection' });
  write(ops, 'batch.run', { kind: 'outreach' });
  const item = app.run('match.list', ops, {}).find(row => row.candidate.id === candidate.id && row.position.id === 'position-a');
  const match = { match_id: item.match_id, candidate_version: item.candidate_version,
    position_version: item.position_version, criteria_version: item.criteria_version };
  const request = { ...match, ...result('interview_held', 1) };
  time += 2 * DAY;
  assert.throws(() => write(other, 'match.recordFeedback', request), { code: 'FORBIDDEN' });
  assert.throws(() => app.run('match.feedbackSummary', candidate, {}), { code: 'FORBIDDEN' });
  assert.throws(() => write(ops, 'match.recordFeedback', { ...request, criteria_version: 'baseline-2' }), { code: 'STALE_VERSION' });
  const saved = write(ops, 'match.recordFeedback', request, 'feedback-test-id');
  assert.equal(write(ops, 'match.recordFeedback', request, 'feedback-test-id').replayed, true);
  const duplicate = write(ops, 'match.recordFeedback', { ...request, occurred_at: request.occurred_at.replace('.000Z', 'Z') });
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.event.id, saved.event.id);
  assert.equal(app.run('match.detail', candidate, match).feedback_timeline, undefined);
  assert.equal(app.run('batch.status', ops, {}).feedback.rows[0].interview_rate, null);

  const draft = app.run('candidate.readDraft', candidate, {});
  const { version } = write(candidate, 'candidate.saveDraft', { version: draft.version, fields: draft.fields });
  assert.throws(() => write(ops, 'match.recordFeedback', request), { code: 'STALE_VERSION' });
  write(candidate, 'candidate.confirm', { version });
  write(candidate, 'consent.record', { purpose: 'internal_match', decision: 'granted', version, notice_version: NOTICE_VERSION });
  const refreshed = app.run('match.detail', ops, match);
  assert.equal(refreshed.candidate_version, version);
  assert.equal(refreshed.feedback_timeline.length, 1);
  assert.equal(refreshed.feedback_timeline[0].candidate_version, draft.version);
  assert.equal(refreshed.feedback_timeline[0].id, saved.event.id);

  time = baseTime + 14 * DAY;
  const reopened = createService({ initial: snapshot, clock: () => time });
  const report = reopened.run('batch.status', ops, {}).feedback.rows[0];
  assert.deepEqual([report.observed_pairs, report.interviews, report.interview_rate], [1, 1, 1]);
});
