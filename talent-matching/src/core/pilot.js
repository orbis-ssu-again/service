import { createHash, randomUUID } from 'node:crypto';
import { authorized, exists, validate } from './errors.js';
import { emptyProfile } from './fixtures.js';

export const accessCode = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export const accessHash = code => createHash('sha256').update(code).digest('hex');
export const PILOT_SESSION_MS = 8 * 60 * 60_000;

const sessionToken = value => typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value);

export function beginPilotSession(state, code, previousToken, time) {
  if (!state.pilot || !accessCode(code)) return null;
  const hash = accessHash(code);
  const existing = Object.entries(state.pilot.credentials).find(([, credential]) => credential.active && credential.hash === hash);
  if (!existing) return null;
  const [id] = existing;
  const token = randomUUID();
  const sessions = state.pilot.sessions ??= {};
  for (const [key, session] of Object.entries(sessions)) {
    if (session.expires <= time) delete sessions[key];
  }
  endPilotSession(state, previousToken);
  sessions[accessHash(token)] = { id, stamp: hash, expires: time + PILOT_SESSION_MS };
  return { actor: state.accounts[id], token };
}

export function lookupPilotSession(state, token, time) {
  if (!sessionToken(token)) return null;
  const session = state.pilot?.sessions?.[accessHash(token)];
  if (!session || session.expires <= time) return null;
  const credential = state.pilot.credentials[session.id];
  return credential?.active && credential.hash === session.stamp ? state.accounts[session.id] : null;
}

export function endPilotSession(state, token) {
  if (!sessionToken(token) || !state.pilot?.sessions) return false;
  const hash = accessHash(token);
  if (!Object.hasOwn(state.pilot.sessions, hash)) return false;
  delete state.pilot.sessions[hash];
  return true;
}

export function pilotSeed() {
  return {
    format: 1, accounts: { ops: { id: 'ops', label: '운영자', role: 'operator' } },
    organizations: {}, profiles: {}, contacts: {}, positions: {}, decisions: {}, pairs: {},
    paused: false, audit: [], receipts: {}, deliveries: {}, protection_requests: {},
    pilot: { credentials: {}, subscriptions: {}, outbox: {}, sessions: {} },
  };
}

export const isParticipantActive = (state, id) => !state.pilot || state.pilot.credentials[id]?.active === true;

export function pilotAccountList(state, actor) {
  authorized(state.pilot && actor.role === 'operator');
  return Object.values(state.accounts).filter(account => account.role !== 'operator').map(account => ({
    ...account, active: isParticipantActive(state, account.id),
    ...((account.role === 'company') && { company_name: state.organizations[account.org_id].name }),
  }));
}

function uniqueHash(state, hash) {
  validate(accessCode(hash) && Object.values(state.pilot.credentials).every(item => item.hash !== hash),
    '새 접속 코드를 발급해주세요.');
}

export function createPilotAccount(state, actor, args) {
  authorized(state.pilot && actor.role === 'operator');
  const { role, credential_hash } = args;
  const name = typeof args.name === 'string' ? args.name.trim() : '';
  const company = typeof args.company === 'string' ? args.company.trim() : '';
  const email = typeof args.email === 'string' ? args.email.trim().toLowerCase() : '';
  validate(['candidate', 'company'].includes(role), '참가자 유형을 선택해주세요.');
  validate(name && name.length <= 80 && (role !== 'company' || (company && company.length <= 100)),
    '담당자 이름과 기업명을 확인해주세요.');
  validate(email.length <= 160 && /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(email), '이메일을 확인해주세요.');
  validate(Object.values(state.contacts).every(item => item.email !== email), '이미 등록된 이메일입니다.');
  uniqueHash(state, credential_hash);
  const id = role + '-' + randomUUID();
  const account = { id, role, label: name };
  if (role === 'company') {
    account.org_id = id;
    state.organizations[id] = { id, name: company };
  } else {
    state.profiles[id] = { id, version: 1, confirmed_version: null, confirmed_at: null, fields: emptyProfile() };
  }
  state.accounts[id] = account;
  state.contacts[id] = { name, email };
  state.pilot.credentials[id] = { hash: credential_hash, active: true };
  return { id, role };
}

export function changePilotAccess(state, actor, { account_id, credential_hash, action }) {
  authorized(state.pilot && actor.role === 'operator');
  const account = Object.hasOwn(state.accounts, account_id) && state.accounts[account_id];
  exists(account && account.role !== 'operator');
  validate(['rotate', 'disable'].includes(action), '지원하는 접근 관리 작업을 선택해주세요.');
  const credential = state.pilot.credentials[account_id];
  if (action === 'rotate') {
    uniqueHash(state, credential_hash);
    credential.hash = credential_hash;
    credential.active = true;
  } else {
    credential.active = false;
    delete state.pilot.subscriptions[account_id];
  }
  return { id: account_id, active: credential.active };
}

export function pilotPreferences(state, actor) {
  authorized(state.pilot && ['candidate', 'company'].includes(actor.role));
  return { email: state.contacts[actor.id]?.email, opted_in: Boolean(state.pilot.subscriptions[actor.id]) };
}

export function setPilotPreferences(state, actor, { opted_in }, time) {
  pilotPreferences(state, actor);
  validate(typeof opted_in === 'boolean', '이메일 알림 수신 여부를 선택해주세요.');
  if (opted_in) {
    authorized(actor.role === 'company' || state.decisions['collection:' + actor.id]?.decision === 'granted',
      '프로필 수집·이용 선택을 먼저 확인해주세요.');
    state.pilot.subscriptions[actor.id] = new Date(time).toISOString();
  } else {
    delete state.pilot.subscriptions[actor.id];
  }
  return pilotPreferences(state, actor);
}

export function erasePilotRecord(state, item) {
  const id = item.record_id;
  const profile = Object.hasOwn(state.profiles, id);
  const field = profile ? 'candidate_id' : 'position_id';
  const pairIds = new Set(Object.values(state.pairs).filter(pair => pair[field] === id).map(pair => pair.id));
  if (profile) {
    delete state.profiles[id];
    delete state.contacts[id];
    delete state.accounts[id];
    delete state.pilot.credentials[id];
    delete state.pilot.subscriptions[id];
    for (const [token, session] of Object.entries(state.pilot.sessions ?? {})) {
      if (session.id === id) delete state.pilot.sessions[token];
    }
    delete state.decisions['collection:' + id];
    delete state.decisions['internal_match:' + id];
  } else {
    delete state.positions[id];
    delete state.decisions['company_name:' + id];
  }
  for (const pairId of pairIds) {
    delete state.pairs[pairId];
    delete state.decisions['summary_share:' + pairId];
    delete state.decisions['identity_share:' + pairId];
  }
  for (const collection of [state.deliveries, state.automation.deliveries, state.match_feedback ?? {}, state.pilot.outbox]) {
    for (const [key, value] of Object.entries(collection)) {
      if (pairIds.has(value.match_id ?? value.feedback_context?.match_id)) delete collection[key];
    }
  }
  for (const [key, receipt] of Object.entries(state.receipts)) {
    if (key.startsWith(id + ':') || receipt.result.id === id || pairIds.has(receipt.result.match_id ?? receipt.result.event?.match_id)) {
      delete state.receipts[key];
    }
  }
  for (const request of Object.values(state.protection_requests)) {
    if (request.record_id !== id && !pairIds.has(request.match_id)) continue;
    delete request.record_id;
    delete request.match_id;
    request.status = 'resolved';
  }
  const catalog = state.automation.catalog;
  if (catalog) {
    const bucket = profile ? 'candidates' : 'positions';
    catalog[bucket] = catalog[bucket].filter(record => record.id !== id);
  }
}
