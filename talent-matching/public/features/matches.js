import { LABELS } from '../contract.js';
import { actions, el, heading, jsonDetail, notice, panel, pill, row } from '../ui.js';
import { feedbackComparison, matchFeedback } from './match-feedback.js';

function reviewPanel(api, control, protection) {
  const followUp = { summary_share: '요약 철회', identity_share: '신원 철회', correction: '정정 요청', deletion: '삭제 요청' };
  return panel(
    row(el('h2', {}, '운영 제어'), pill(protection.paused ? '신규 작업 중지' : '운영 가능')),
    row(
      control(protection.paused ? '운영 재개' : '신규 공개·연결 중지',
        () => api.write('protection.stop', { paused: !protection.paused }), 'danger'),
      ...(api.mode === 'mock' ? [
        control('모의 데이터 초기화', () => api.read('demo.reset')),
        control('다음 연결을 실패 상태로', () => api.read('demo.deliveryFault', { enabled: true })),
        control('연결 오류 해제', () => api.read('demo.deliveryFault', { enabled: false })),
      ] : []),
    ),
    ...protection.requests.map(item => row(
      el('span', { class: 'meta' }, followUp[item.stage] + (item.record_id || item.match_id ? ' · ' + (item.record_id ?? item.match_id) : '')),
      pill(item.status === 'follow_up_pending' ? '처리 대기' : api.pilot ? '처리 완료' : '모의 처리 완료'),
      item.status === 'follow_up_pending'
        ? control(api.pilot && item.stage === 'deletion' ? '삭제 처리' : '후속 처리 확인', () => {
          if (api.pilot && item.stage === 'deletion' && !confirm('요청한 데이터와 관련 매칭을 삭제하시겠습니까?')) return;
          return api.write('protection.resolve', { request_id: item.id });
        }) : null,
    )),
  );
}

function shareForm(request, purpose, context, api, control) {
  const checks = request.fields.map(key => ({
    key,
    input: el('input', { type: 'checkbox', checked: !api.pilot, value: key }),
  }));
  const change = decision => api.write('consent.record', {
    ...context, purpose, decision, notice_version: api.noticeVersion,
    fields: checks.filter(item => item.input.checked).map(item => item.key),
  });
  return el('fieldset', { class: 'stack' },
    el('legend', {}, purpose === 'summary_share' ? '후보 요약 제공' : '신원·연락처 제공'),
    el('p', {}, request.company_name + ' · ' + request.position_title),
    ...checks.map(({ key, input }) => {
      const value = request.preview[key];
      return el('label', { class: 'row' }, input, (LABELS[key] ?? key) + ' · ' + (Array.isArray(value) ? value.join(', ') : value));
    }),
    row(control('선택 항목 제공 허용', () => change('granted'), 'primary'),
      control('제공 거절', () => change('declined'))),
  );
}

function matchActions(item, api, control) {
  const context = {
    match_id: item.match_id, candidate_version: item.candidate_version, position_version: item.position_version,
  };
  const call = (operation, parameters = {}) => () => api.write(operation, { ...context, ...parameters });
  const actions = [];
  const allowed = new Set(item.allowed_actions);
  if (allowed.has('express_interest')) actions.push(
    control('관심 있음', call('match.expressInterest', { interest: 'interested' })),
    control('관심 없음', call('match.expressInterest', { interest: 'declined' })),
  );
  const definitions = [
    ['request_summary', '요약 동의 요청', 'match.requestShare', { purpose: 'summary_share' }],
    ['request_identity', '신원 동의 요청', 'match.requestShare', { purpose: 'identity_share' }],
    ['approve_summary', '요약 공개 승인', 'match.review', { action: 'approve_summary' }],
    ['approve_connection', '연결 검토 승인', 'match.review', { action: 'approve_connection' }],
    ['connect', api.pilot ? '연락처 제공' : '모의 연결', 'match.connect', {}],
    ['record_outcome', '면접 진행 기록', 'match.recordOutcome', { outcome: 'interview_held' }],
    ['withdraw_summary', '요약 제공 철회', 'protection.withdraw', { purpose: 'summary_share' }],
    ['withdraw_identity', '신원 제공 철회', 'protection.withdraw', { purpose: 'identity_share' }],
  ];
  for (const [key, label, operation, parameters] of definitions) {
    if (allowed.has(key)) actions.push(control(label, call(operation, parameters), key === 'connect' ? 'primary' : ''));
  }
  if (allowed.has('request_clarification')) {
    const check = item.checks.find(check => check.result === 'needs_confirmation');
    actions.push(control('구직자에게 보완 요청', call('match.review', {
      action: 'request_clarification', assignee: 'candidate', check_key: check.key,
    })));
  }
  return [
    actions.length ? row(...actions) : null,
    ...Object.entries(item.disclosure_requests ?? {}).map(([purpose, request]) =>
      shareForm(request, purpose, context, api, control)),
  ];
}

function matchCard(item, api, control) {
  const title = item.position.title ?? (item.position.role?.value || '채용 기회');
  const company = item.position.company_name;
  const disclosureText = { locked: item.proposal ? '제안 도착' : '외부 공개 대기', summary_visible: '요약 제공',
    connected: api.pilot ? '연락처 제공 완료' : '모의 연결 완료' };
  return el('article', { class: 'panel stack', 'data-match': item.match_id },
    el('div', {},
      el('div', { class: 'row spread' }, el('h2', {}, title), pill(item.eligibility)),
      company ? el('p', {}, company) : null,
      el('p', { class: 'meta' }, item.candidate ? item.candidate.id + ' · ' + item.position.id : disclosureText[item.disclosure_state]),
    ),
    el('div', { class: 'summary stack' },
      row(pill(disclosureText[item.disclosure_state]),
        el('span', { class: 'meta' }, '구직자 ' + (LABELS[item.candidate_interest] ?? item.candidate_interest)),
        el('span', { class: 'meta' }, '기업 ' + (LABELS[item.company_interest] ?? item.company_interest))),
      item.checks ? row(...item.checks.map(({ key, result }) =>
        el('span', { class: 'pill ' + result }, (LABELS[key] ?? key) + ' · ' + LABELS[result]))) : null,
      item.summary ? el('dl', {}, ...Object.entries(item.summary).flatMap(([key, value]) => [
        el('dt', {}, LABELS[key] ?? key), el('dd', {}, Array.isArray(value) ? value.join(', ') : value),
      ])) : null,
      item.identity ? el('dl', {}, ...Object.entries(item.identity).flatMap(([key, value]) => [
        el('dt', {}, LABELS[key] ?? key), el('dd', {}, value),
      ])) : null,
      item.outcome ? pill({ interview_scheduled: '면접 예정', interview_held: '면접 진행', hired: '채용', closed: '종료' }[item.outcome]) : null,
      item.clarification ? notice('보완 요청 · ' + (LABELS[item.clarification.check_key] ?? item.clarification.check_key)) : null,
    ),
    ...matchActions(item, api, control),
    api.actor.role === 'operator' ? matchFeedback(item, api, control) : null,
    api.pilot ? null : jsonDetail('API 응답', item),
  );
}

export async function mount(root, { api }) {
  const descriptions = {
    operator: '매칭 근거와 응답을 검토하고, 같은 조건에서 추천 기준별 성과를 비교합니다.',
    candidate: '제안받은 기회와 추천 근거를 보고 관심과 공개 범위를 선택합니다.',
    company: '승인된 범위의 후보 요약을 보고 면접 관심을 기록합니다.',
  };
  root.append(heading(api.pilot && api.actor.role !== 'operator' ? '받은 제안' : '매칭·운영', descriptions[api.actor.role]));
  const feedback = el('div');
  const content = el('div', { class: 'stack' });
  root.append(feedback, content);
  let query = {};
  const refresh = async () => {
    const operator = api.actor.role === 'operator';
    const [matches, protection, report] = await Promise.all([
      api.read('match.list', { view_as: api.actor.role }),
      operator ? api.read('protection.status') : null,
      operator ? api.read('match.feedbackSummary', query) : null,
    ]);
    const cards = matches.map(item => matchCard(item, api, control));
    const waiting = api.pilot && !operator
      ? panel(el('h2', {}, '아직 받은 제안이 없습니다'),
        el('p', {}, api.actor.role === 'candidate'
          ? '프로필을 확인하고 내부 매칭에 참여하면 다음 배치에서 조건에 맞는 공고를 확인합니다.'
          : '채용 공고를 확정하고 사명 공개를 허용하면 다음 배치에서 조건에 맞는 후보를 확인합니다.'))
      : panel(el('h2', {}, '공개된 매칭이 없습니다'),
        el('p', {}, '동의와 운영 검토가 완료되면 해당 매칭이 이곳에 표시됩니다.'));
    content.replaceChildren(
      ...(protection ? [reviewPanel(api, control, protection)] : []),
      ...(report ? [feedbackComparison(report, next => { query = next; }, control)] : []),
      cards.length ? el('div', { class: 'match-grid' }, cards) : waiting,
    );
  };
  const control = actions(root, feedback, refresh);
  await refresh();
}
