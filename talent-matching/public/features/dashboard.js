import { action, alertFor, el, heading, notice } from '../ui.js';
import { feedbackResults } from './match-feedback.js';

const names = { collection: '기업·구직자 수집', outreach: '매칭·연락' };
const timestamp = new Intl.DateTimeFormat('ko-KR', {
  month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
  hourCycle: 'h23', timeZone: 'Asia/Seoul',
});
const time = value => value ? timestamp.format(new Date(value)) : '—';
const number = value => value?.toLocaleString('ko-KR') ?? '—';

function metric(label, value, unit) {
  return el('div', { class: 'panel metric' }, el('span', { class: 'metric-label' }, label),
    el('div', { class: 'metric-value' }, el('strong', {}, number(value)), el('span', {}, unit)));
}

function statsOf(run) {
  const s = run.stats;
  return run.kind === 'collection'
    ? '구직자 ' + s.candidates + '명 · 포지션 ' + s.positions + '건 · 신규 ' + s.added + '건 · 갱신 ' + s.updated + '건'
    : '검토 ' + s.compared + '쌍 · 적합 ' + s.eligible + '쌍 · '
      + (run.pilot ? '받은 제안 등록 ' + s.posted : '모의 발송 ' + s.simulated) + '건';
}

function pipelineStage(name, data, run) {
  const scheduled = data.scheduled[name];
  return el('li', { class: 'pipeline-stage' },
    el('div', { class: 'row spread' },
      el('h3', {}, names[name]),
      el('span', { class: 'pill timing' }, scheduled.interval_ms / 60000 + '분 주기')),
    el('p', { class: 'meta' }, scheduled.last ? statsOf(scheduled.last) : '첫 실행 대기'),
    el('dl', { class: 'schedule-meta' }, el('dt', {}, '마지막 실행'), el('dd', {}, time(scheduled.last?.finished_at)),
      el('dt', {}, '다음 실행'), el('dd', {}, time(scheduled.next_at))),
    name === 'outreach' && data.outreach_blocked
      ? notice('운영 보호가 켜져 있어 연락 배치가 중지되었습니다.') : null,
    run,
  );
}

function matchResults(stats) {
  const headline = el('div', { class: 'row spread' },
    el('h2', {}, '최근 매칭 판정'), stats && el('span', { class: 'meta' }, '검토 ' + stats.compared + '쌍'));
  if (!stats) return el('section', { class: 'panel match-summary stack' }, headline, el('p', {}, '매칭 배치 결과를 기다리고 있습니다.'));
  const groups = [
    ['조건 충족', stats.eligible, 'eligible'],
    ['불충족', stats.ineligible, 'ineligible'],
    ['확인 필요', stats.needs_confirmation, 'review'],
  ];
  const guards = [
    ['보호 조건', stats.blocked], ['버전 변경', stats.stale], ['중복 차단', stats.duplicate],
  ];
  return el('section', { class: 'panel match-summary stack' }, headline,
    el('div', { class: 'match-bars' }, ...groups.map(([label, count, tone]) =>
      el('div', { class: 'match-bar' },
        el('div', { class: 'row spread' }, el('span', {}, label), el('strong', {}, number(count) + '쌍')),
        el('meter', { class: 'quality-' + tone, min: 0, max: Math.max(stats.compared, 1), value: count, 'aria-label': label }),
      ),
    )),
    el('div', { class: 'match-guards' }, ...guards.map(([label, count]) =>
      el('span', {}, label + ' ' + count))),
  );
}

function historyPanel(history) {
  const heading = el('h2', {}, '최근 배치 실행');
  if (!history.length) return el('section', { class: 'panel activity stack' }, heading, el('p', {}, '실행 이력이 없습니다.'));
  return el('section', { class: 'panel activity stack' },
    heading,
    el('ul', { class: 'event-list' }, history.map(item => el('li', {},
      el('div', { class: 'row spread' },
        el('div', { class: 'row' }, el('strong', {}, names[item.kind]),
          el('span', { class: 'pill kind' }, item.trigger === 'scheduled' ? '예약' : '수동')),
        el('time', { datetime: item.finished_at }, time(item.finished_at))),
      el('p', {}, statsOf(item))))),
  );
}

function feed(title, items, fallback) {
  return el('section', { class: 'panel activity stack' }, el('h2', {}, title), items.length
    ? el('ul', { class: 'event-list' }, items) : el('p', {}, fallback));
}

function render(data, control) {
  const running = data.enabled && !data.paused;
  const collection = data.catalog;
  const lastOutreach = data.scheduled.outreach.last?.stats;
  return [
    el('section', { class: 'row spread system-strip' },
      el('div', { class: 'system-state' },
        el('span', { class: 'system-indicator' + (running ? ' active' : ''), 'aria-hidden': 'true' }),
        el('strong', {}, running ? '자동 실행 중' : data.paused ? '예약 일시중지' : '수동 실행 모드')),
      control(data.paused ? '예약 실행 재개' : '예약 실행 일시중지', 'batch.pause', { paused: !data.paused }, 'strip-control')),
    data.error ? notice(data.error.message + ' ' + time(data.error.at), true) : null,
    el('section', { class: 'metrics-grid', 'aria-label': '운영 지표' },
      metric('수집 구직자', collection?.candidates, '명'),
      metric('수집 채용기업', collection?.companies, '곳'),
      metric(data.pilot ? '받은 제안 등록' : '누적 모의 발송', data.total_messages, '건'),
      metric('구독 신청', data.total_applications, '건')),
    el('div', { class: 'overview-grid' },
      el('section', { class: 'panel pipeline stack' }, el('h2', {}, '배치 흐름'),
        el('ol', { class: 'pipeline-steps' },
          pipelineStage('collection', data, control('수집 지금 실행', 'batch.run', { kind: 'collection' })),
          pipelineStage('outreach', data, control('매칭·연락 지금 실행', 'batch.run', { kind: 'outreach' })))),
      matchResults(lastOutreach)),
    data.feedback ? feedbackResults(data.feedback, { entryLink: true }) : null,
    data.email ? el('section', { class: 'panel stack' }, el('h2', {}, '이메일 알림'),
      el('p', { class: 'meta' }, data.email.enabled
        ? '처리 대기 ' + data.email.pending + '건 · 발송 서비스 접수 ' + data.email.accepted + '건 · 실패 ' + data.email.failed + '건'
        : '참가자 자동 이메일은 꺼져 있습니다. 공고 안내는 위 Gmail 메뉴에서 개별 발송할 수 있습니다.')) : null,
    el('div', { class: 'activity-grid' },
      historyPanel(data.history),
      feed('최근 제안 메시지', data.messages.map(item => el('li', {},
        el('div', { class: 'row spread' }, el('strong', {}, item.recipient === 'candidate' ? '구직자' : '기업'),
          el('span', { class: 'pill kind' }, item.channel === 'inbox' ? '받은 제안'
            : (item.channel === 'linkedin' ? 'LinkedIn' : '이메일') + ' · 모의')),
        el('p', {}, item.message))), '기록된 제안 메시지가 없습니다.')),
    feed('최근 구독 신청', data.applications.map(item => el('li', {},
      el('div', { class: 'row spread' }, el('strong', {}, ({checkout:'[구독 신청] ',launch:'[출시 알림] '}[item.purpose]??'')+(item.name ?? item.company ?? '')),
        el('time', { datetime: item.received_at }, time(item.received_at))),
      item.purpose==='launch' ? null : el('p', {}, item.desired_role ?? item.position),
      item.email ? el('p', { class: 'meta' }, item.email) : null)), '접수된 신청이 없습니다.'),
  ];
}

export async function mount(root, { api }) {
  const feedback = el('div', { class: 'feedback' });
  const content = el('div', { class: 'stack dashboard-content' });
  root.append(heading('자동화 대시보드', '수집, 매칭, 연락의 실행 상태와 다음 배치 일정을 확인합니다.'), feedback, content);
  let busy = false;
  let last;
  async function refresh() {
    const data = await api.read('batch.status');
    const signature = JSON.stringify(data);
    if (signature === last) return;
    last = signature;
    content.replaceChildren(...render(data, control).filter(Boolean));
  }
  const control = (label, operation, args, style) => action(label, async () => {
    if (busy) return;
    busy = true;
    for (const button of content.querySelectorAll('button')) button.disabled = true;
    feedback.replaceChildren();
    try {
      await api.write(operation, args);
      await refresh();
      feedback.replaceChildren(notice('요청을 처리했습니다.'));
    } catch (error) {
      feedback.replaceChildren(alertFor(error));
    } finally {
      busy = false;
      for (const button of content.querySelectorAll('button')) button.disabled = false;
    }
  }, style);
  await refresh();
  if (api.pilot) {
    const { mountOutreach } = await import('./outreach.js');
    const tools = el('div');
    content.before(tools);
    await mountOutreach(tools, api, JSON.parse(last).email.enabled);
  }
  const poll = setInterval(async () => {
    if (!root.isConnected) return clearInterval(poll);
    if (busy || document.hidden) return;
    busy = true;
    try {
      await refresh();
      if (feedback.querySelector('[role="alert"]')) feedback.replaceChildren();
    } catch (error) {
      feedback.replaceChildren(alertFor(error));
    } finally {
      busy = false;
    }
  }, api.pilot ? 15000 : 4000);
}
