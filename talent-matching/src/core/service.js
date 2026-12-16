import { discover } from '../features/discovery.js';
import { openings } from '../catalog/openings.js';
import { createHash, randomUUID } from 'node:crypto';
import { NOTICE_VERSION, SHARE_FIELDS } from '../../public/contract.js';
import { applyForSubscription, batchOverview, BATCH_NAMES, DEFAULT_INTERVALS, ensureAutomation, nextBatchTime, runBatch } from './automation.js';
import { ApiError, allow, authorized, exists, requireThat, validate } from './errors.js';
import { emptyPosition, now, seed } from './fixtures.js';
import { decision, handoff, reconcilePairs } from './matching.js';
import { allowedActions, factsFor, owns, pairVersion, projectMatch, visible } from './policy.js';
import { matchContext, recordFeedback } from '../features/match-feedback/events.js';
import { feedbackSummary } from '../features/match-feedback/summary.js';
import {
  beginPilotSession, changePilotAccess, createPilotAccount, endPilotSession, erasePilotRecord,
  lookupPilotSession, pilotAccountList, pilotPreferences, setPilotPreferences,
} from './pilot.js';
import { claimGmail, unsubscribeNotice, createOutreach, listOutreach, updateOutreach } from './recruiting.js';
import { finishNotice, leaseNotice } from './outbox.js';
import {
  confirmationIssues, identifier, isConfirmed, isObject, requireVersion, validateFields, writableFields,
} from './records.js';

function candidateRecord(state, actor, args) {
  authorized(actor.role === 'candidate');
  exists(!args.candidate_id || args.candidate_id === actor.id);
  return state.profiles[actor.id];
}

function positionRecord(state, actor, args) {
  authorized(actor.role === 'company');
  const position = Object.hasOwn(state.positions, args.position_id) && state.positions[args.position_id];
  exists(position && position.org_id === actor.org_id);
  return position;
}

function pairRecord(state, actor, args, { mutation = false, protection = false } = {}) {
  const pair = Object.hasOwn(state.pairs, args.match_id) && state.pairs[args.match_id];
  exists(pair);
  const facts = factsFor(state, pair);
  exists(protection ? owns(pair, facts, actor) : visible(state, pair, facts, actor));
  if (mutation && (args.candidate_version !== pair.candidate_version || args.position_version !== pair.position_version
    || facts.profile.version !== pair.candidate_version || facts.position.version !== pair.position_version)) {
    throw new ApiError('STALE_VERSION', 409, '양쪽의 최신 버전을 다시 불러와주세요.');
  }
  return { pair, facts };
}

function draft(state, kind, record) {
  const details = {
    ...record, fields: writableFields(record.fields),
    confirmation_issues: confirmationIssues(kind, record.fields),
  };
  if (kind === 'candidate') {
    return {
      ...details, handoff: handoff(state, record),
      collection_consent: Boolean(decision(state, 'collection', record.id)),
      internal_match_consent: Boolean(decision(state, 'internal_match', record.id, record.version)),
    };
  }
  return {
    ...details, company_name: state.organizations[record.org_id].name,
    company_name_consent: Boolean(decision(state, 'company_name', record.id, record.version)),
  };
}

function save(state, actor, args, kind, record) {
  requireVersion(record, args.version);
  if (kind === 'candidate') {
    requireThat(decision(state, 'collection', actor.id), 'CONSENT_REQUIRED', 409, '수집·이용 선택을 먼저 확인해주세요.');
  }
  record.fields = validateFields(kind, args.fields);
  record.version += 1;
  for (const pair of relatedPairs(state, kind, record.id)) cancelRelease(state, pair, 'record_updated');
  return { id: record.id, version: record.version };
}

function confirmRecord(state, actor, args, kind, record) {
  requireVersion(record, args.version);
  if (kind === 'candidate') {
    requireThat(decision(state, 'collection', actor.id), 'CONSENT_REQUIRED', 409, '수집·이용 선택을 먼저 확인해주세요.');
  }
  const issues = confirmationIssues(kind, record.fields);
  validate(!issues.length, '기준본 확인 전에 보완해주세요.', { fields: issues });
  record.confirmed_version = record.version;
  record.confirmed_at = now();
  return { id: record.id, version: record.version };
}

function relatedPairs(state, kind, id) {
  const field = kind === 'candidate' ? 'candidate_id' : 'position_id';
  return Object.values(state.pairs).filter(pair => pair[field] === id);
}

function protectionItem(state, pair, stage, reason) {
  const id = randomUUID();
  state.protection_requests[id] = { id, match_id: pair.id, stage, reason, status: 'follow_up_pending', at: now() };
}

function cancelRelease(state, pair, reason, scope = 'all') {
  if (pair.delivery_id) {
    state.deliveries[pair.delivery_id].status = 'revoked';
    protectionItem(state, pair, 'identity_share', reason);
    pair.delivery_id = null;
    pair.outcome = null;
  }
  pair.requests.identity_share = false;
  pair.connection_review = null;
  if (scope === 'identity_share') return;
  if (pair.summary_review) protectionItem(state, pair, 'summary_share', reason);
  pair.summary_review = null;
  pair.requests.summary_share = false;
  pair.candidate_interest = 'pending';
  pair.company_interest = 'pending';
  // Revoked approvals can only be restored by a fresh decision.
  for (const purpose of ['summary_share', 'identity_share']) delete state.decisions[purpose + ':' + pair.id];
}

function writeDecision(state, actor, purpose, scope, version, choice, fields = []) {
  const id = randomUUID();
  state.decisions[purpose + ':' + scope] = {
    id, actor_id: actor.id, decision: choice, version, fields, notice_version: NOTICE_VERSION, at: now(),
  };
  return { id, purpose, decision: choice };
}

function consentScope(state, actor, args, protect) {
  const { purpose } = args;
  if (purpose === 'collection' || purpose === 'internal_match') {
    const profile = candidateRecord(state, actor, args);
    if (!protect) requireVersion(profile, args.version);
    return { scope: profile.id, version: purpose === 'collection' ? null : profile.version,
      profile, pairs: relatedPairs(state, 'candidate', profile.id) };
  }
  if (purpose === 'company_name') {
    const position = positionRecord(state, actor, args);
    if (!protect) requireVersion(position, args.version);
    return { scope: position.id, version: position.version, position, pairs: relatedPairs(state, 'position', position.id) };
  }
  validate(Object.hasOwn(SHARE_FIELDS, purpose), '지원하는 동의 목적을 선택해주세요.');
  authorized(actor.role === 'candidate');
  const { pair, facts } = pairRecord(state, actor, args, { mutation: !protect, protection: protect });
  return { scope: pair.id, version: pairVersion(pair), pair, facts, pairs: [pair] };
}

function consent(state, actor, args) {
  const { purpose, decision: choice } = args;
  validate(['granted', 'declined'].includes(choice), '허용 또는 거절을 선택해주세요.');
  validate(args.notice_version === NOTICE_VERSION, '최신 안내문 버전을 확인해주세요.');
  const context = consentScope(state, actor, args, false);
  let fields = [];
  if (purpose === 'internal_match' && choice === 'granted') {
    requireThat(decision(state, 'collection', actor.id) && isConfirmed(context.profile) && context.profile.fields.intent === 'active',
      'CONSENT_REQUIRED', 409, '수집·이용 선택, 활성 구직 의향과 프로필 확인이 필요합니다.');
  }
  if (context.position && choice === 'granted') {
    allow(isConfirmed(context.position) && context.position.fields.status === 'open', '확인된 채용요청이 필요합니다.');
  }
  if (context.pair && choice === 'granted') {
    requireAction(state, context.pair, context.facts, actor,
      purpose === 'summary_share' ? 'decide_summary' : 'decide_identity');
    fields = args.fields;
    validate(Array.isArray(fields) && fields.length > 0 && new Set(fields).size === fields.length
      && fields.every(key => SHARE_FIELDS[purpose].includes(key)), '제공할 항목을 확인해주세요.');
  }
  if (choice === 'declined') cancelConsents(state, actor, purpose, context, 'declined');
  return writeDecision(state, actor, purpose, context.scope, context.version, choice, fields);
}

function cancelConsents(state, actor, purpose, context, reason) {
  if (purpose === 'collection') {
    writeDecision(state, actor, 'internal_match', context.scope, context.profile.version, 'withdrawn');
    if (state.pilot) delete state.pilot.subscriptions[actor.id];
  }
  for (const pair of context.pairs) cancelRelease(state, pair, purpose + '_' + reason, purpose);
}

function withdraw(state, actor, args) {
  const context = consentScope(state, actor, args, true);
  cancelConsents(state, actor, args.purpose, context, 'withdrawn');
  return writeDecision(state, actor, args.purpose, context.scope, context.version, 'withdrawn');
}

function requireAction(state, pair, facts, actor, action) {
  allow(allowedActions(state, pair, facts, actor).includes(action), '현재 상태에서 이 작업을 진행할 수 없습니다.');
}

function interest(state, actor, args, pair, facts, _fault, time) {
  authorized(['candidate', 'company'].includes(actor.role));
  requireAction(state, pair, facts, actor, 'express_interest');
  validate(['interested', 'declined'].includes(args.interest), '관심 상태를 선택해주세요.');
  const field = actor.role + '_interest';
  if (pair[field] !== args.interest) {
    cancelRelease(state, pair, 'interest_changed', 'identity_share');
    // An earlier opt-in must not authorize a new connection after interest changes.
    delete state.decisions['identity_share:' + pair.id];
    pair[field] = args.interest;
    recordFeedback(state, pair, {
      type: args.interest, reported_by: actor.role, occurred_at: new Date(time).toISOString(),
    }, actor, time);
    if (state.pilot && pair.candidate_interest === 'interested' && pair.company_interest === 'interested' && !facts.summary) {
      pair.requests.summary_share = true;
    }
  }
  return { match_id: pair.id, interest: args.interest };
}

function requestShare(state, actor, args, pair, facts) {
  authorized(actor.role === 'operator');
  validate(Object.hasOwn(SHARE_FIELDS, args.purpose), '공개 목적을 선택해주세요.');
  requireAction(state, pair, facts, actor, args.purpose === 'summary_share' ? 'request_summary' : 'request_identity');
  pair.requests[args.purpose] = true;
  return { match_id: pair.id, purpose: args.purpose };
}

function review(state, actor, args, pair, facts) {
  authorized(actor.role === 'operator');
  validate(['approve_summary', 'approve_connection', 'request_clarification'].includes(args.action), '검토 작업을 선택해주세요.');
  requireAction(state, pair, facts, actor, args.action);
  if (args.action === 'request_clarification') {
    validate(args.assignee === 'candidate' && facts.matching.checks
      .some(check => check.key === args.check_key && check.result === 'needs_confirmation'),
    '미확인 항목과 확인 담당자를 선택해주세요.');
    pair.clarification = { check_key: args.check_key, assignee: args.assignee, at: now() };
  } else {
    const field = args.action === 'approve_summary' ? 'summary_review' : 'connection_review';
    pair[field] = { by: actor.id, at: now() };
  }
  return { match_id: pair.id, action: args.action };
}

function connect(state, actor, args, pair, facts, deliveryFault) {
  authorized(actor.role === 'operator');
  requireAction(state, pair, facts, actor, 'connect');
  if (deliveryFault || !state.contacts[pair.candidate_id]) {
    throw new ApiError('DELIVERY_UNCONFIRMED', 503, '모의 전달이 확인되지 않았습니다. 상태를 확인한 뒤 다시 시도해주세요.');
  }
  const deliveryId = randomUUID();
  const status = state.pilot ? 'shared' : 'simulated';
  state.deliveries[deliveryId] = {
    id: deliveryId, match_id: pair.id, version: pairVersion(pair),
    fields: facts.identity.fields, status, at: now(),
  };
  pair.delivery_id = deliveryId;
  return { match_id: pair.id, delivery_id: deliveryId, status };
}

function stop(state, actor, args) {
  authorized(actor.role === 'operator');
  validate(typeof args.paused === 'boolean', '중지 여부를 선택해주세요.');
  if (args.paused && !state.paused) {
    for (const pair of Object.values(state.pairs)) {
      if (!pair.delivery_id) {
        cancelRelease(state, pair, 'operations_stopped', 'identity_share');
        delete state.decisions['identity_share:' + pair.id];
      }
      if (!pair.summary_review) {
        pair.requests.summary_share = false;
        delete state.decisions['summary_share:' + pair.id];
      }
    }
  }
  state.paused = args.paused;
  return { paused: state.paused };
}

const reads = {
  'outreach.catalog': (state, actor) => {
    authorized(state.pilot && actor.role === 'operator');
    return openings;
  },
  'outreach.list': listOutreach,
  'pilot.accounts': pilotAccountList,
  'pilot.preferences': pilotPreferences,
  'candidate.readDraft': (state, actor, args) => draft(state, 'candidate', candidateRecord(state, actor, args)),
  'position.readDraft': (state, actor, args) => draft(state, 'position', positionRecord(state, actor, args)),
  'position.list': (state, actor) => {
    authorized(actor.role === 'company');
    return Object.values(state.positions).filter(item => item.org_id === actor.org_id)
      .map(item => ({ id: item.id, title: item.fields.title, version: item.version, status: item.fields.status }));
  },
  'match.list': (state, actor, args) => {
    authorized(!args.view_as || args.view_as === actor.role);
    return Object.values(state.pairs).flatMap(pair => {
      const facts = factsFor(state, pair);
      if (!visible(state, pair, facts, actor) || (args.position_id && pair.position_id !== args.position_id)) return [];
      return [projectMatch(state, pair, facts, actor)];
    });
  },
  'match.detail': (state, actor, args) => {
    authorized(!args.view_as || args.view_as === actor.role);
    const { pair, facts } = pairRecord(state, actor, args);
    return projectMatch(state, pair, facts, actor);
  },
  'match.feedbackSummary': (state, actor, args, time) => {
    authorized(actor.role === 'operator');
    return feedbackSummary(state, args, time);
  },
  'protection.status': (state, actor) => {
    authorized(actor.role === 'operator');
    return { paused: state.paused, requests: Object.values(state.protection_requests) };
  },
};

const matchMutation = run => (state, actor, args, fault, time) => {
  const { pair, facts } = pairRecord(state, actor, args, { mutation: true });
  return run(state, actor, args, pair, facts, fault, time);
};

const outcomeFeedback = {
  interview_scheduled: 'interview_scheduled', interview_held: 'interview_held', hired: 'started_work', closed: 'closed',
};

const writes = {
  'pilot.createAccount': createPilotAccount,
  'pilot.access': changePilotAccess,
  'pilot.preferencesSet': (state, actor, args, _fault, time) => setPilotPreferences(state, actor, args, time),
  'candidate.saveDraft': (s, a, p) => save(s, a, p, 'candidate', candidateRecord(s, a, p)),
  'candidate.confirm': (s, a, p) => confirmRecord(s, a, p, 'candidate', candidateRecord(s, a, p)),
  'position.create': (state, actor) => {
    authorized(actor.role === 'company');
    const id = 'position-' + randomUUID();
    state.positions[id] = { id, org_id: actor.org_id, version: 1, confirmed_version: null,
      confirmed_at: null, fields: emptyPosition() };
    return { id, version: 1 };
  },
  'position.saveDraft': (s, a, p) => save(s, a, p, 'position', positionRecord(s, a, p)),
  'position.confirm': (s, a, p) => confirmRecord(s, a, p, 'position', positionRecord(s, a, p)),
  'consent.record': consent,
  'match.expressInterest': matchMutation(interest),
  'match.requestShare': matchMutation(requestShare),
  'match.review': matchMutation(review),
  'match.connect': matchMutation(connect),
  'match.recordOutcome': matchMutation((state, actor, args, pair, facts, _fault, time) => {
    authorized(actor.role === 'operator');
    requireAction(state, pair, facts, actor, 'record_outcome');
    validate(typeof args.outcome === 'string' && Object.hasOwn(outcomeFeedback, args.outcome), '결과를 선택해주세요.');
    if (pair.outcome !== args.outcome) recordFeedback(state, pair, {
      type: outcomeFeedback[args.outcome], reported_by: 'operator', occurred_at: new Date(time).toISOString(),
    }, actor, time);
    pair.outcome = args.outcome;
    return { match_id: pair.id, outcome: pair.outcome };
  }),
  'match.recordFeedback': (state, actor, args, _fault, time) => {
    authorized(actor.role === 'operator');
    const { pair } = pairRecord(state, actor, args, { mutation: true });
    requireThat(args.criteria_version === matchContext(pair).criteria_version,
      'STALE_VERSION', 409, '추천 기준 버전을 다시 불러와주세요.');
    const result = args.occurred_at === undefined ? { ...args, occurred_at: new Date(time).toISOString() } : args;
    return recordFeedback(state, pair, result, actor, time);
  },
  'protection.withdraw': withdraw,
  'protection.stop': stop,
  'outreach.create': createOutreach,
  'outreach.update': updateOutreach,
  'batch.run': (state, actor, args, _fault, time) => {
    authorized(actor.role === 'operator');
    return runBatch(state, args.kind, 'manual', time);
  },
  'batch.pause': (state, actor, args) => {
    authorized(actor.role === 'operator');
    validate(typeof args.paused === 'boolean', '예약 실행 상태를 선택해주세요.');
    ensureAutomation(state).paused = args.paused;
    return { paused: args.paused };
  },
  'subscription.applyPublic': (state, actor, args, _fault, time) => {
    authorized(actor.role === 'public');
    validate(args.purpose === undefined || ['checkout','launch'].includes(args.purpose), '신청 유형을 확인해주세요.');
    validate(!('company' in args || 'position' in args || args.audience === 'company'),
      '구직자 신청만 가능합니다.', {fields:['name','desired_role']});
    return applyForSubscription(state, args, time);
  },
  'protection.request': (state, actor, args) => {
    authorized(actor.role === 'candidate' || actor.role === 'company');
    validate(['correction', 'deletion'].includes(args.action), '정정 또는 삭제 요청을 선택해주세요.');
    const record = actor.role === 'candidate' ? candidateRecord(state, actor, args) : positionRecord(state, actor, args);
    const id = randomUUID();
    state.protection_requests[id] = { id, record_id: record.id, stage: args.action, status: 'follow_up_pending', at: now() };
    return { id, status: 'follow_up_pending' };
  },
  'protection.resolve': (state, actor, args) => {
    authorized(actor.role === 'operator');
    const item = Object.hasOwn(state.protection_requests, args.request_id) && state.protection_requests[args.request_id];
    exists(item);
    if (state.pilot && item.status === 'follow_up_pending' && item.stage === 'deletion') erasePilotRecord(state, item);
    item.status = state.pilot ? 'resolved' : 'resolved_simulated';
    return { id: item.id, status: item.status };
  },
};

function stableJson(value) {
  if (Array.isArray(value)) return '[' + value.map(stableJson).join(',') + ']';
  if (!isObject(value)) return JSON.stringify(value);
  return '{' + Object.keys(value).sort()
    .map(key => JSON.stringify(key) + ':' + stableJson(value[key])).join(',') + '}';
}

export function createService({ initial = seed(), persist = () => {}, mock = false,
  automatic = false, intervals = DEFAULT_INTERVALS, clock = Date.now } = {}) {
  let state = initial;
  let deliveryFault = false;
  let scheduledError = null;
  let resumeAfter = 0;
  ensureAutomation(state);
  reconcilePairs(state);

  function commit(next) {
    persist(next);
    state = next;
  }

  return {
    discover: (action, args, identity, mode) => discover(state, commit, action, args, identity, mode, clock()),
    accounts: () => Object.values(state.accounts),
    actor: id => identifier(id) && Object.hasOwn(state.accounts, id) ? state.accounts[id] : null,
    signInPilot(code, previousToken) {
      const next = structuredClone(state);
      const session = beginPilotSession(next, code, previousToken, clock());
      if (session) commit(next);
      return session;
    },
    pilotActor(token) {
      return lookupPilotSession(state, token, clock());
    },
    signOutPilot(token) {
      const next = structuredClone(state);
      if (endPilotSession(next, token)) commit(next);
    },
    unsubscribe(token) {
      const next = structuredClone(state);
      if (unsubscribeNotice(next,token)) commit(next);
    },
    claimGmail(token,id) {
      const next = structuredClone(state);
      const lease = claimGmail(next,lookupPilotSession(next,token,clock()),id,clock());
      commit(next);
      return lease;
    },
    finishGmail(id,status) {
      if (state.pilot?.outbox[id]?.status !== 'gmail_sending') return;
      const next = structuredClone(state);
      next.pilot.outbox[id].status = status;
      commit(next);
    },
    leaseNotification() {
      if (!state.pilot?.emailEnabled) return null;
      const next = structuredClone(state);
      const lease = leaseNotice(next, clock());
      if (lease) commit(next);
      return lease;
    },
    finishNotification(id, status) {
      const next = structuredClone(state);
      finishNotice(next, id, status);
      commit(next);
    },
    tick() {
      const time = clock();
      if (!automatic || state.automation.paused || time < resumeAfter) return;
      for (const kind of BATCH_NAMES) {
        if (kind === 'outreach' && (state.paused || !state.automation.catalog)) continue;
        if (nextBatchTime(state.automation, kind, intervals, time) > time) continue;
        try {
          const next = structuredClone(state);
          runBatch(next, kind, 'scheduled', time);
          commit(next);
          scheduledError = null;
        } catch (error) {
          scheduledError = { kind, at: new Date(time).toISOString(), message: '예약 배치 실행 또는 저장에 실패했습니다.' };
          resumeAfter = time + 60_000;
          console.error('ORBIS batch', kind, error.code ?? error.name);
          return { failed: true };
        }
      }
    },
    run(operation, actor, args) {
      validate(isObject(args), '요청 객체가 필요합니다.');
      if (operation === 'demo.reset' || operation === 'demo.deliveryFault') {
        authorized(mock && actor.role === 'operator', '이 기능은 운영자 모의 API에서만 사용할 수 있습니다.');
        if (operation === 'demo.reset') {
          state = seed();
          ensureAutomation(state);
          reconcilePairs(state);
          deliveryFault = false;
        } else {
          validate(typeof args.enabled === 'boolean', '오류 발생 여부를 선택해주세요.');
          deliveryFault = args.enabled;
        }
        return { mock: true, delivery_fault: deliveryFault };
      }
      if (operation === 'batch.status') {
        authorized(actor.role === 'operator');
        const time = clock();
        return {
          ...batchOverview(state, { intervals, enabled: automatic, time, error: scheduledError }),
          feedback: feedbackSummary(state, {}, time),
        };
      }
      if (Object.hasOwn(reads, operation)) return reads[operation](state, actor, args, clock());
      exists(Object.hasOwn(writes, operation));
      validate(typeof args.operation_id === 'string' && /^[a-zA-Z0-9-]{8,80}$/.test(args.operation_id), 'operation_id가 필요합니다.');
      const key = actor.id + ':' + args.operation_id;
      const fingerprint = createHash('sha256').update(stableJson({ operation, args })).digest('hex');
      const previous = state.receipts[key];
      if (previous) {
        allow(previous.fingerprint === fingerprint, '같은 작업 ID에 다른 요청을 사용할 수 없습니다.');
        return { ...previous.result, replayed: true };
      }
      const next = structuredClone(state);
      const result = { ...writes[operation](next, actor, args, deliveryFault, clock()), operation_id: args.operation_id };
      reconcilePairs(next);
      next.receipts[key] = { fingerprint, result };
      next.audit.push({ actor_id: actor.id, role: actor.role, operation, operation_id: args.operation_id, at: now() });
      commit(next);
      return result;
    },
  };
}
