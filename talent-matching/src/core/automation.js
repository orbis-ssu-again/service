import { randomUUID } from 'node:crypto';
import { allow, validate } from './errors.js';
import { currentPair, evaluate, handoff } from './matching.js';
import { nameConsent } from './policy.js';
import { contextKey, matchContext } from '../features/match-feedback/events.js';
import { isParticipantActive } from './pilot.js';
import { queueMatchNotices } from './outbox.js';
import { isConfirmed } from './records.js';

export const BATCH_NAMES = ['collection', 'outreach'];
export const DEFAULT_INTERVALS = { collection: 60 * 60_000, outreach: 15 * 60_000 };

const demoDirectory = {
  candidates: { 'candidate-1': 'linkedin', 'candidate-2': 'email', 'candidate-3': 'linkedin', 'candidate-4': 'email' },
  positions: { 'position-a': 'email', 'position-b': 'linkedin' },
};

const roles = { backend: '백엔드 개발', frontend: '프론트엔드 개발', fullstack: '풀스택 개발', app: '앱 개발', data_ai: '데이터·AI 개발' };

export function ensureAutomation(state) {
  return state.automation ??= {
    paused: false, catalog: null, runs: [], last: {}, deliveries: {}, applications: {},
  };
}

function collectRecords(directory, records) {
  return Object.entries(directory).flatMap(([id, channel]) => {
    const record = records[id];
    if (!record) return [];
    return [{ id, version: record.version, channel }];
  });
}

function collect(state, automation, at) {
  const catalogRow = ({ id, version }) => ({ id, version, channel: 'inbox' });
  const candidates = state.pilot
    ? Object.values(state.profiles).filter(profile => isParticipantActive(state, profile.id) && handoff(state, profile) === 'received').map(catalogRow)
    : collectRecords(demoDirectory.candidates, state.profiles);
  const positions = state.pilot
    ? Object.values(state.positions).filter(position => isParticipantActive(state, position.org_id) && isConfirmed(position)
      && position.fields.status === 'open' && nameConsent(state, position)).map(catalogRow)
    : collectRecords(demoDirectory.positions, state.positions);
  const previous = new Map([...(automation.catalog?.candidates ?? []), ...(automation.catalog?.positions ?? [])]
    .map(row => [row.id, row.version]));
  automation.catalog = { candidates, positions, collected_at: at };
  return {
    candidates: candidates.length, positions: positions.length,
    companies: new Set(positions.map(row => state.positions[row.id].org_id)).size,
    added: candidates.concat(positions).filter(item => !previous.has(item.id)).length,
    updated: candidates.concat(positions).filter(item => previous.has(item.id) && previous.get(item.id) !== item.version).length,
  };
}

function prepareMessages(candidate, position, role, context) {
  return [
    {
      recipient: 'candidate', channel: candidate.channel,
      message: 'ORBIS에서 희망 조건에 맞는 ' + role + ' 포지션을 찾았습니다. 제안에 관심 있으신가요?',
    },
    {
      recipient: 'company', channel: position.channel,
      message: 'ORBIS에서 ' + role + ' 포지션의 기술·경력 조건에 맞는 후보를 찾았습니다. 후보 요약 검토에 관심 있으신가요?',
    },
  ].map(message => ({ ...message, ...context, state: message.channel === 'inbox' ? 'posted' : 'simulated' }));
}

function report(state, automation, at) {
  allow(automation.catalog, '수집 배치를 먼저 실행해주세요.');
  allow(!state.paused, '신규 공개·연결 보호가 켜져 있어 연락을 진행할 수 없습니다.');
  const stats = { compared: 0, eligible: 0, ineligible: 0, needs_confirmation: 0,
    blocked: 0, stale: 0, duplicate: 0, simulated: 0, posted: 0 };
  const items = new Map(Object.values(state.pairs).map(item => [item.candidate_id + ':' + item.position_id, item]));
  for (const candidate of automation.catalog.candidates) {
    for (const position of automation.catalog.positions) {
      stats.compared += 1;
      const profile = state.profiles[candidate.id];
      const job = state.positions[position.id];
      if (profile?.version !== candidate.version || job?.version !== position.version) {
        stats.stale += 1;
        continue;
      }
      if (!currentPair(state, { candidate_id: candidate.id, position_id: position.id }) || !nameConsent(state, job)) {
        stats.blocked += 1;
        continue;
      }
      const { eligibility } = evaluate(profile, job);
      stats[eligibility] += 1;
      if (eligibility !== 'eligible') continue;

      const key = candidate.id + ':' + position.id;
      const pair = items.get(key);
      if (pair?.candidate_interest === 'declined' || pair?.company_interest === 'declined' || pair?.delivery_id) {
        stats.blocked += 1;
        continue;
      }
      if (state.pilot && !pair) continue;
      const deliveryKey = state.pilot ? contextKey(matchContext(pair)) : key;
      if (automation.deliveries[deliveryKey]) {
        stats.duplicate += 1;
        continue;
      }
      const role = roles[job.fields.role.value] ?? '개발';
      const messages = prepareMessages(candidate, position, role, {
        pair: key, title: job.fields.title, sent_at: at,
      });
      automation.deliveries[deliveryKey] = {
        sent_at: at, messages,
        ...(pair && { feedback_context: {
          ...matchContext(pair), candidate_id: candidate.id, position_id: position.id,
          role: job.fields.role.value, sent_at: at, delivered_at: { candidate: at, company: at },
        } }),
      };
      if (state.pilot) {
        queueMatchNotices(state, pair, job.org_id, deliveryKey, at);
        stats.posted += messages.length;
      } else {
        stats.simulated += messages.length;
      }
    }
  }
  return stats;
}

export function runBatch(state, kind, trigger, time) {
  validate(BATCH_NAMES.includes(kind), '실행할 배치를 선택해주세요.');
  const automation = ensureAutomation(state);
  const stamp = new Date(time).toISOString();
  const stats = kind === 'collection' ? collect(state, automation, stamp) : report(state, automation, stamp);
  const run = { id: randomUUID(), kind, trigger, finished_at: stamp, status: 'completed', stats,
    ...(state.pilot && { pilot: true }) };
  automation.last[kind] = run;
  automation.runs.unshift(run);
  automation.runs = automation.runs.slice(0, 100);
  return run;
}

export function nextBatchTime(automation, name, intervals, time) {
  const last = automation.last[name];
  return last ? Date.parse(last.finished_at) + intervals[name] : time;
}

export function batchOverview(state, { intervals, enabled, time, error }) {
  const automation = ensureAutomation(state);
  const scheduled = {};
  for (const name of BATCH_NAMES) {
    const isPaused = !enabled || automation.paused || (name === 'outreach' && state.paused);
    scheduled[name] = {
      interval_ms: intervals[name],
      next_at: isPaused ? null : new Date(nextBatchTime(automation, name, intervals, time)).toISOString(),
      last: automation.last[name] ?? null,
    };
  }
  return {
    pilot: Boolean(state.pilot),
    ...(state.pilot && { email: {
      enabled: state.pilot.emailEnabled,
      pending: Object.values(state.pilot.outbox).filter(item => ['queued', 'sending'].includes(item.status)).length,
      accepted: Object.values(state.pilot.outbox).filter(item => item.status === 'accepted').length,
      failed: Object.values(state.pilot.outbox).filter(item => item.status === 'failed').length,
    } }),
    enabled, paused: automation.paused, outreach_blocked: state.paused,
    error, scheduled, catalog: automation.catalog ? automation.last.collection.stats : null,
    history: automation.runs.slice(0, 12),
    messages: Object.values(automation.deliveries).reverse().flatMap(item => item.messages).slice(0, 12),
    total_messages: Object.values(automation.deliveries).reduce((count, item) => count + item.messages.length, 0),
    applications: Object.values(automation.applications).reverse()
      .slice(0, 8).map(({ id, audience, name, desired_role, company, position, received_at, email, purpose }) =>
        ({ id, ...(purpose && {purpose}), ...(audience === 'candidate' ? { audience, name, desired_role } : { company, position }),
          received_at, ...(state.pilot && { email }) })),
    total_applications: Object.keys(automation.applications).length,
  };
}

export function applyForSubscription(state, args, time) {
  const clean = (field, limit) => typeof args[field] === 'string' && args[field].trim().length <= limit
    ? args[field].trim() : '';
  const applicantField = 'name';
  const roleField = 'desired_role';
  const applicant = clean(applicantField, 80);
  const email = clean('email', 160).toLowerCase();
  const role = clean(roleField, 160);
  const invalid = [];
  const launch = args.purpose === 'launch';
  if (!launch && !applicant) invalid.push(applicantField);
  if (!/^\S+@[^\s@]+\.[^\s@]+$/.test(email) || email.split('@').length !== 2) invalid.push('email');
  if (!launch && !role) invalid.push(roleField);
  if (args.agreed !== true) invalid.push('agreed');
  validate(!invalid.length, '신청에 필요한 항목을 확인해주세요.', { fields: invalid });
  const application = {
    ...(['checkout','launch'].includes(args.purpose) && {purpose:args.purpose}),
    ...(args.purpose === 'checkout' && args.subscriberHash && {subscriberHash:args.subscriberHash}),
    id: randomUUID(), audience:'candidate', email, ...(!launch && { [applicantField]:applicant, [roleField]:role }), agreed: true,
    received_at: new Date(time).toISOString(), status: 'received',
  };
  ensureAutomation(state).applications[application.id] = application;
  return { id: application.id, status: application.status };
}
