import { SCHEMA_VERSION, SHARE_FIELDS, TAXONOMY_VERSION } from '../../public/contract.js';
import { currentPair, decision, evaluate } from './matching.js';
import { feedbackTimeline, matchContext } from '../features/match-feedback/events.js';
import { currentProposal } from './proposals.js';

export const pairVersion = pair => pair.candidate_version + ':' + pair.position_version;
export const nameConsent = (state, position) => decision(state, 'company_name', position.id, position.version);

export function factsFor(state, pair) {
  const profile = state.profiles[pair.candidate_id];
  const position = state.positions[pair.position_id];
  const matching = evaluate(profile, position);
  const current = currentPair(state, pair) && pair.candidate_version === profile.version
    && pair.position_version === position.version;
  const name = nameConsent(state, position) ? state.organizations[position.org_id].name : null;
  const summary = decision(state, 'summary_share', pair.id, pairVersion(pair));
  const identity = decision(state, 'identity_share', pair.id, pairVersion(pair));
  const canPrepare = !state.paused && current && matching.eligibility === 'eligible' && Boolean(name);
  const summaryApproved = current && Boolean(name && summary && pair.summary_review)
    && matching.eligibility === 'eligible';
  const bothInterested = pair.candidate_interest === 'interested' && pair.company_interest === 'interested';
  const connected = summaryApproved && bothInterested && identity && pair.delivery_id
    && state.deliveries[pair.delivery_id]?.status === (state.pilot ? 'shared' : 'simulated');
  const proposed = current && matching.eligibility === 'eligible' && Boolean(name && currentProposal(state, pair));
  return {
    profile, position, matching, current, name, summary, identity, canPrepare,
    summaryApproved, bothInterested, proposed, connected: Boolean(connected),
  };
}

export function owns(pair, facts, actor) {
  switch (actor.role) {
    case 'operator': return true;
    case 'candidate': return pair.candidate_id === actor.id;
    case 'company': return facts.position.org_id === actor.org_id;
    default: return false;
  }
}

export function visible(state, pair, facts, actor) {
  if (!owns(pair, facts, actor)) return false;
  if (state.pilot && actor.role !== 'operator') return facts.proposed;
  switch (actor.role) {
    case 'operator': return true;
    case 'candidate': return facts.current && facts.matching.eligibility !== 'ineligible';
    case 'company': return facts.summaryApproved;
    default: return false;
  }
}

export function allowedActions(state, pair, facts, actor) {
  if (!visible(state, pair, facts, actor)) return [];
  if (actor.role === 'operator') {
    const actions = [];
    if (facts.current && facts.matching.eligibility === 'needs_confirmation' && !state.paused) actions.push('request_clarification');
    if (!facts.canPrepare) return actions;
    if (state.pilot && (!facts.proposed || !facts.bothInterested)) return actions;
    if (!pair.requests.summary_share && !facts.summary) actions.push('request_summary');
    if (facts.summary && !pair.summary_review) actions.push('approve_summary');
    if (facts.summaryApproved && facts.bothInterested && !pair.requests.identity_share && !facts.identity) actions.push('request_identity');
    if (facts.summaryApproved && facts.bothInterested && facts.identity && !pair.connection_review) actions.push('approve_connection');
    if (facts.summaryApproved && facts.bothInterested && facts.identity && pair.connection_review && !pair.delivery_id) actions.push('connect');
    if (facts.connected) actions.push('record_outcome');
    return actions;
  }
  const actions = [];
  if (actor.role === 'candidate') {
    if (facts.summary) actions.push('withdraw_summary');
    if (facts.identity) actions.push('withdraw_identity');
  }
  if (!facts.canPrepare || facts.connected) return actions;
  actions.push('express_interest');
  if (actor.role === 'candidate') {
    if (pair.requests.summary_share && !facts.summary) actions.push('decide_summary');
    if (pair.requests.identity_share && facts.summaryApproved && facts.bothInterested && !facts.identity) actions.push('decide_identity');
  }
  return actions;
}

function summaryFields(facts) {
  const c = facts.profile.fields;
  const p = facts.position.fields;
  const months = c.experience_months.value;
  return {
    roles: c.roles.value.filter(role => role === p.role.value),
    skills: (p.required_skills.value ?? []).filter(skill => (c.skills.value ?? []).includes(skill)),
    experience_band: months === 0 ? '0개월' : months <= 12 ? '1~12개월' : '13~36개월',
  };
}

const pick = (values, fields) => Object.fromEntries(fields.map(key => [key, values[key]]));

function publicPosition(facts) {
  const { fields } = facts.position;
  const commonFields = pick(fields, ['role', 'required_skills', 'experience_months', 'employment', 'work_mode', 'region', 'start_by']);
  return {
    ...commonFields,
    ...(facts.name && { company_name: facts.name, title: fields.title }),
    compensation: fields.compensation_public ? fields.compensation : { status: 'unanswered' },
  };
}

export function projectMatch(state, pair, facts, actor) {
  const { position, profile, matching } = facts;
  const allowed_actions = allowedActions(state, pair, facts, actor);
  const disclosure_state = facts.connected ? 'connected' : facts.summaryApproved ? 'summary_visible' : 'locked';
  const shared = {
    schema_version: SCHEMA_VERSION, taxonomy_version: TAXONOMY_VERSION,
    match_id: pair.id, candidate_version: pair.candidate_version, position_version: pair.position_version,
    eligibility: matching.eligibility, evidence_confidence: matching.evidence_confidence,
    company_interest: pair.company_interest, candidate_interest: pair.candidate_interest,
    disclosure_state, allowed_actions, outcome: facts.connected ? pair.outcome : null,
  };
  if (actor.role === 'operator') {
    return {
      ...shared, ...matching, current: facts.current,
      criteria_version: matchContext(pair).criteria_version,
      feedback_timeline: feedbackTimeline(state, pair),
      candidate: { id: profile.id, version: profile.version },
      position: { id: position.id, version: position.version, company_name: facts.name, title: position.fields.title },
      clarification: pair.clarification,
      review: { summary: pair.summary_review, connection: pair.connection_review },
      delivery: facts.connected ? { id: pair.delivery_id, status: state.deliveries[pair.delivery_id].status } : null,
    };
  }
  if (actor.role === 'candidate') {
    const disclosure_requests = {};
    for (const purpose of Object.keys(SHARE_FIELDS)) {
      const action = purpose === 'summary_share' ? 'decide_summary' : 'decide_identity';
      if (!allowed_actions.includes(action)) continue;
      disclosure_requests[purpose] = {
        company_name: facts.name, position_title: position.fields.title,
        fields: SHARE_FIELDS[purpose],
        preview: purpose === 'summary_share' ? summaryFields(facts) : state.contacts[actor.id],
      };
    }
    return {
      ...shared, position: publicPosition(facts), disclosure_requests,
      ...(facts.proposed && state.pilot ? { proposal: true } : {}),
      checks: matching.checks.filter(check => check.key !== 'compensation' || position.fields.compensation_public),
      clarification: pair.clarification?.assignee === 'candidate' ? pair.clarification : null,
    };
  }
  return {
    ...shared, position: { id: position.id, title: position.fields.title },
    ...(facts.summaryApproved ? { summary: pick(summaryFields(facts), facts.summary.fields) } : {}),
    ...(facts.proposed && state.pilot ? { proposal: true } : {}),
    ...(facts.connected && { identity: pick(state.contacts[profile.id], facts.identity.fields) }),
  };
}
