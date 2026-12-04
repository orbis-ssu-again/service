import { randomUUID } from 'node:crypto';
import { isConfirmed } from './records.js';
import { CRITERIA_VERSION } from '../features/match-feedback/events.js';
import { isParticipantActive } from './pilot.js';

export function decision(state, purpose, scope, version) {
  const item = state.decisions[purpose + ':' + scope];
  return item?.decision === 'granted' && (version === undefined || item.version === version) ? item : null;
}

export function handoff(state, profile) {
  if (profile.fields.intent !== 'active' || !isConfirmed(profile)) return 'not_confirmed';
  if (!decision(state, 'collection', profile.id)
    || !decision(state, 'internal_match', profile.id, profile.version)) return 'not_consented';
  // Matching reads the same confirmed version synchronously in this single-process pilot.
  return 'received';
}

export function currentPair(state, pair) {
  const profile = state.profiles[pair.candidate_id];
  const position = state.positions[pair.position_id];
  return Boolean(profile && position && isParticipantActive(state, profile.id) && isParticipantActive(state, position.org_id)
    && handoff(state, profile) === 'received' && isConfirmed(position) && position.fields.status === 'open');
}

export function reconcilePairs(state) {
  const known = new Map(Object.values(state.pairs).map(pair => [pair.candidate_id + ':' + pair.position_id, pair]));
  for (const profile of Object.values(state.profiles)) {
    for (const position of Object.values(state.positions)) {
      if (!currentPair(state, { candidate_id: profile.id, position_id: position.id })) continue;
      const previous = known.get(profile.id + ':' + position.id);
      if (previous?.candidate_version === profile.version && previous.position_version === position.version) continue;
      const id = previous?.id ?? randomUUID();
      state.pairs[id] = {
        id, candidate_id: profile.id, position_id: position.id,
        candidate_version: profile.version, position_version: position.version,
        criteria_version: CRITERIA_VERSION,
        candidate_interest: 'pending', company_interest: 'pending', requests: {},
        summary_review: null, connection_review: null, clarification: null,
        delivery_id: null, outcome: null,
      };
    }
  }
}

const overlap = (left, right) => left.min <= right.max && right.min <= left.max;
const setIncludes = (list, item) => list.includes(item);

function satisfies(condition, requirement, predicate) {
  if (condition.status === 'no_preference') return 'pass';
  if (condition.status !== 'confirmed') return 'needs_confirmation';
  return predicate(condition.value, requirement) ? 'pass' : 'fail';
}

function compare(candidate, requirement, predicate) {
  switch (requirement.status) {
    case 'not_applicable':
    case 'explicit_none':
    case 'no_preference':
      return 'pass';
    case 'confirmed':
      return satisfies(candidate, requirement.value, predicate);
    default:
      return 'needs_confirmation';
  }
}

function noneOf(condition, id) {
  if (condition.status === 'explicit_none') return 'pass';
  if (condition.status !== 'confirmed') return 'needs_confirmation';
  return condition.value.includes(id) ? 'fail' : 'pass';
}

export function evaluate(profile, position) {
  const c = profile.fields;
  const p = position.fields;
  const skillResult = p.required_skills.status === 'explicit_none'
    || (p.required_skills.status === 'confirmed' && !p.required_skills.value.length)
    ? 'pass'
    : p.required_skills.status === 'confirmed' && c.skills.status === 'confirmed'
      ? (p.required_skills.value.every(skill => c.skills.value.includes(skill)) ? 'pass' : 'fail')
      : 'needs_confirmation';
  const evidence = skillResult === 'pass' && p.required_skills.status === 'confirmed'
    ? c.evidence.filter(item => item.skills.some(skill => p.required_skills.value.includes(skill)))
    : [];
  // Undisclosed employer compensation is optional unless the candidate supplied a binding range.
  const compensation = c.compensation.status === 'confirmed'
    ? (p.compensation.status === 'confirmed' ? compare(c.compensation, p.compensation, overlap) : 'needs_confirmation')
    : c.compensation.status === 'conflict' ? 'needs_confirmation' : 'pass';
  const checks = [
    { key: 'role', result: compare(c.roles, p.role, setIncludes) },
    { key: 'required_skills', result: skillResult, evidence_refs: evidence.map(item => item.id) },
    { key: 'experience', result: compare(c.experience_months, p.experience_months, (months, span) => months >= span.min && months <= span.max) },
    { key: 'employment', result: compare(c.employment, p.employment, setIncludes) },
    { key: 'work_mode', result: compare(c.work_modes, p.work_mode, setIncludes) },
    { key: 'region', result: p.work_mode.value === 'remote' ? 'pass' : compare(c.regions, p.region, setIncludes) },
    { key: 'start_date', result: compare(c.available_from, p.start_by, (available, deadline) => available <= deadline) },
    { key: 'compensation', result: compensation },
    { key: 'exclusions', result: noneOf(c.excluded_org_ids, position.org_id) },
    { key: 'duplicate', result: noneOf(c.prior_position_ids, position.id) },
  ];
  const eligibility = checks.some(check => check.result === 'fail') ? 'ineligible'
    : checks.some(check => check.result === 'needs_confirmation') ? 'needs_confirmation' : 'eligible';
  return {
    eligibility, checks: checks.map(check => ({ evidence_refs: [], ...check })),
    evidence_confidence: evidence.length ? 'self_reported' : 'limited',
    review_codes: checks.filter(check => check.result !== 'pass')
      .map(check => check.key.toUpperCase() + '_' + check.result.toUpperCase()),
  };
}
