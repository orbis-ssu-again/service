import { randomUUID } from 'node:crypto';
import { openings } from '../../public/features/openings.js';
import { isOpen, proposal, recommend, roles } from '../../public/features/recommend.js';
import { allow, authorized, exists, validate } from './errors.js';
import { accessHash } from './pilot.js';

function address(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  validate(email.length <= 160 && /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email), '이메일을 확인해주세요.');
  return email;
}

export function listOutreach(state, actor) {
  authorized(state.pilot && actor.role === 'operator');
  return Object.values(state.pilot.outbox).filter(job => job.kind === 'opening').reverse().map(job => ({
    id: job.id, title: job.title, status: job.status, created_at: job.created_at, email: job.email,
    message: job.status === 'manual' ? job.message : undefined,
  }));
}

export function createOutreach(state, actor, args, _fault, time) {
  authorized(state.pilot && actor.role === 'operator');
  allow(!state.automation.paused && !state.paused, '연락이 일시중지되어 있습니다.');
  const email = address(args.email);
  validate(args.confirmed === true && roles.includes(args.role) && typeof args.skills === 'string'
    && args.skills.length <= 150 && typeof args.experience === 'string' && /^(?:[0-9]|[12][0-9]|30)?$/.test(args.experience),
    '직무와 경력, 연락 가능 여부를 확인해주세요.');
  const reason = typeof args.reason === 'string' ? args.reason.trim() : '';
  validate(reason.length >= 10 && reason.length <= 300 && !/https?:|[\r\n]/i.test(reason), '추천 이유를 한 문단으로 작성해주세요.');
  const match = recommend(openings, {role:args.role, skills:args.skills, experience:args.experience}, time)
    .find(row => row.job.id === args.opening);
  allow(match?.matches.length, '기술이 일치하는 현재 공고를 선택해주세요.');
  allow(args.experience !== '' || match.job.years[0] === 0 && match.job.years[1] === null,
    '경력을 확인하거나 경력 무관 공고를 선택해주세요.');
  const key = accessHash(email);
  allow(!state.pilot.noOutreach?.[key], '수신 거부한 주소입니다.');
  const job = match.job;
  allow(!Object.values(state.pilot.outbox).some(item => item.kind === 'opening' && item.contact === key
    && (item.opening === job.id || Date.parse(item.created_at) > time - 7 * 86400000)),
    '같은 공고를 이미 제안했거나 최근 7일 내 연락한 주소입니다.');
  const id = randomUUID();
  const status = state.pilot.emailEnabled ? 'queued' : 'manual';
  state.pilot.outbox[id] = { id, status, kind:'opening', email, contact:key, opening:job.id,
    title: job.company + ' · ' + job.title, message:proposal(job,reason),
    attempts:0, next_at:time, created_at:new Date(time).toISOString() };
  return { id, status };
}

export function updateOutreach(state, actor, args) {
  authorized(state.pilot && actor.role === 'operator');
  const job = Object.hasOwn(state.pilot.outbox, args.id) && state.pilot.outbox[args.id];
  exists(job && job.kind === 'opening');
  if (args.action === 'suppress') {
    state.pilot.noOutreach ??= {};
    state.pilot.noOutreach[job.contact] = true;
    for (const item of Object.values(state.pilot.outbox).filter(item => item.contact === job.contact)) {
      item.status = 'suppressed';
      delete item.email;
      delete item.message;
    }
  } else {
    allow(job.status === 'manual' && args.action === 'sent', '수동 발송 대기 중인 제안만 완료할 수 있습니다.');
    job.status = 'manual_sent';
  }
  return {id:job.id, status:job.status};
}

export function validateOpeningNotice(state, job, time) {
  const opening = openings.find(item => item.id === job.opening);
  return opening && isOpen(opening,time) && !state.pilot.noOutreach?.[job.contact];
}
