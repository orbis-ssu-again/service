import { normalizeMatchFeedback } from './events.js';

const DAY = 86_400_000;

export function exampleFeedback(time) {
  const at = (daysAgo, dayOffset = 0) => new Date(time - (daysAgo - dayOffset) * DAY).toISOString();
  const proposals = [];
  const events = [];
  const criteriaVersions = ['demo-a', 'demo-b'];
  const add = (version, number, daysAgo, feedback, failed = false) => {
    const id = version + '-' + number;
    const sent_at = at(daysAgo);
    const proposal = {
      match_id: id, candidate_id: 'candidate-' + id, position_id: 'position-' + id,
      candidate_version: 1, position_version: 1, criteria_version: version, role: 'backend', sent_at,
      delivered_at: { candidate: sent_at, company: failed ? null : sent_at },
    };
    proposals.push(proposal);
    feedback.forEach(([type, reported_by, dayOffset, reason]) => {
      const { event } = normalizeMatchFeedback(proposal, { type, reported_by, reason, occurred_at: at(daysAgo, dayOffset) });
      events.push(event);
    });
  };
  const interview = [['interested', 'candidate', 1], ['interested', 'company', 2], ['interview_held', 'operator', 5]];
  add('demo-a', 1, 40, interview);
  add('demo-a', 2, 38, [['declined', 'candidate', 1, 'compensation_mismatch']]);
  add('demo-a', 3, 36, [['no_reply', 'operator', 6]]);
  add('demo-b', 1, 40, [...interview, ['started_work', 'company', 7]]);
  add('demo-b', 2, 38, interview);
  add('demo-b', 3, 36, [['hiring_stopped', 'company', 4]]);
  add('demo-b', 4, 35, [['delivery_failed', 'system', 0]], true);
  add('demo-b', 5, 2, [['interested', 'candidate', 1]]);
  return { proposals, events, criteriaVersions };
}
