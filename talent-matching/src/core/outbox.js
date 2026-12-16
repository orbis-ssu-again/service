import { randomUUID } from 'node:crypto';
import { validateOpeningNotice } from './recruiting.js';
import { factsFor } from './policy.js';
import { isParticipantActive } from './pilot.js';
import { contextKey, matchContext } from '../features/match-feedback/events.js';

const maxRetry = 23 * 60 * 60_000;
const delay = 5 * 60_000;

export function queueMatchNotices(state, pair, companyId, deliveryKey, at) {
  if (!state.pilot.emailEnabled) return;
  for (const actor_id of [pair.candidate_id, companyId]) {
    if (!state.pilot.subscriptions[actor_id]) continue;
    const id = randomUUID();
    state.pilot.outbox[id] = {
      id, actor_id, match_id: pair.id, delivery_key: deliveryKey, status: 'queued',
      created_at: at, next_at: Date.parse(at), attempts: 0,
    };
  }
}

export function leaseNotice(state, time) {
  if (!state.pilot?.emailEnabled || state.paused || state.automation.paused) return null;
  const job = Object.values(state.pilot.outbox).find(item =>
    ['queued', 'sending'].includes(item.status) && item.next_at <= time);
  if (!job) return null;
  const pair = state.pairs[job.match_id];
  const contact = state.contacts[job.actor_id];
  const external = job.kind === 'opening';
  if (external ? !validateOpeningNotice(state, job, time) : !pair || !contact || !state.pilot.subscriptions[job.actor_id] || !isParticipantActive(state, job.actor_id)
    || contextKey(matchContext(pair)) !== job.delivery_key || !factsFor(state, pair).proposed) {
    job.status = 'cancelled';
    return { job };
  }
  if (time >= Date.parse(job.created_at) + maxRetry || job.attempts >= 8) {
    job.status = 'failed';
    return { job };
  }
  job.status = 'sending';
  job.attempts += 1;
  job.next_at = Math.min(time + delay * job.attempts, Date.parse(job.created_at) + maxRetry);
  return { job, email: external ? job.email : contact.email };
}

export function finishNotice(state, id, status) {
  const job = state.pilot.outbox[id];
  if (job?.status === 'sending') job.status = status;
}

export function resendMailer({ key, from, origin, request = fetch }) {
  return async ({ id, email, message }) => {
    try {
      const result = await request('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', 'Idempotency-Key': 'orbis/' + id },
        body: JSON.stringify({
          from, to: [email], subject: message?.subject ?? 'ORBIS에 새 매칭 제안이 있습니다',
          ...(message?.html && {html:message.html}),
          ...(message?.unsubscribe && {headers:{'List-Unsubscribe':'<'+message.unsubscribe+'>','List-Unsubscribe-Post':'List-Unsubscribe=One-Click'}}),
          text: message?.text ?? 'ORBIS 파일럿에 로그인해 새 매칭 제안 또는 알림 수신 설정을 확인해주세요.\n' + origin + '/matches',
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (result.ok) return 'accepted';
      return result.status === 429 || result.status >= 500 ? 'queued' : 'failed';
    } catch {
      return 'queued';
    }
  };
}
