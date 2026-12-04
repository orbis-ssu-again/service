import { FEEDBACK_REASONS, FEEDBACK_REPORTERS, FEEDBACK_TYPES, OBSERVATION_DAYS, PARTICIPANT_RESPONSES, REPORT_ROLES } from '../feedback-contract.js';
import { el, panel, pill, row } from '../ui.js';

const percent = new Intl.NumberFormat('ko-KR', { style: 'percent', maximumFractionDigits: 1 });
const timestamp = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });

const field = (label, input) => el('label', { class: 'form-field' }, el('span', {}, label), input);
const options = (values, selected) => Object.entries(values).map(([value, label]) =>
  el('option', { value, selected: value === String(selected) }, label));
const select = (values, selected) => el('select', {}, options(values, selected));

export function feedbackResults(report, { header, entryLink = false } = {}) {
  return panel(
    row(el('h2', {}, '추천 기준별 성과'), pill(report.dataset === 'example' ? '합성 A/B 예제'
      : report.pilot ? '파일럿 기록' : '데모 기록')),
    header,
    el('p', { class: 'meta' },
      REPORT_ROLES[report.role] + ' · 제안 기간 ' + report.cohort_start + ' ~ ' + report.cohort_end + ' (UTC) · 양측 전달 후 '
      + report.observation_days + '일 관찰'),
    report.rows.length ? el('div', { class: 'feedback-comparison' }, report.rows.map(item =>
      el('article', { class: 'feedback-result stack' },
        el('h3', {}, item.criteria_version),
        el('div', { class: 'feedback-rate' },
          el('div', { class: 'meta' }, '제안당 실제 면접률'),
          el('strong', {}, item.interview_rate === null ? '비교 대기' : percent.format(item.interview_rate))),
        el('dl', { class: 'feedback-counts' },
          ...[
            ['관찰 완료', item.observed_pairs], ['관찰 중', item.watching_pairs], ['상호 관심', item.mutual_interest],
            ['실제 면접', item.interviews], ['실제 입사', item.starts], ['미응답', item.no_reply],
            ['전달 실패', item.delivery_failed], ['채용 중단', item.hiring_stopped],
          ].flatMap(([label, count]) => [el('dt', {}, label), el('dd', {}, count + '쌍')]),
          ...(item.delivery_pending ? [el('dt', {}, '전달 확인 대기'), el('dd', {}, item.delivery_pending + '쌍')] : [])),
        ...Object.entries(item.fit_reasons).map(([code, count]) =>
          el('p', { class: 'meta' }, FEEDBACK_REASONS[code] + ' · ' + count + '쌍')),
      ))) : el('p', { class: 'notice' }, '비교 대기 · 선택한 직무의 제안 기록이 없습니다.'),
    entryLink ? el('a', { class: 'meta', href: '/matches' }, '매칭 응답 기록 및 기준 비교') : null,
  );
}

export function feedbackComparison(report, change, control) {
  const role = select(REPORT_ROLES, report.role);
  const duration = select(Object.fromEntries(OBSERVATION_DAYS.map(days => [days, days + '일'])), report.observation_days);
  const dataset = select(report.pilot ? { live: '파일럿 제안' }
    : { live: '이 환경의 제안 기록', example: '합성 A/B 예제' }, report.dataset);
  const filters = el('div', { class: 'row feedback-filters' },
    field('데이터', dataset),
    field('직무', role),
    field('관찰 기간', duration),
    control('비교 적용', () => change({ role: role.value, observation_days: Number(duration.value), dataset: dataset.value })),
  );
  return feedbackResults(report, { header: filters });
}

function editor(item, api, control) {
  const type = select(FEEDBACK_TYPES, 'interested');
  const reporter = el('select');
  const reason = select(FEEDBACK_REASONS, 'unknown');
  const reasonField = field('거절 사유', reason);
  const time = el('input', { type: 'datetime-local' });
  let pending;
  let participantResponse;
  function updateFields() {
    const isResponse = PARTICIPANT_RESPONSES.includes(type.value);
    const reporters = isResponse
      ? { candidate: FEEDBACK_REPORTERS.candidate, company: FEEDBACK_REPORTERS.company }
      : FEEDBACK_REPORTERS;
    const selected = participantResponse === isResponse ? reporter.value : isResponse ? 'candidate' : 'operator';
    participantResponse = isResponse;
    reporter.replaceChildren(...options(reporters, selected));
    reasonField.hidden = type.value !== 'declined';
  }
  type.addEventListener('change', updateFields);
  updateFields();
  const save = () => {
    if (!time.reportValidity()) throw new Error('발생 시각을 입력해주세요.');
    const data = {
      match_id: item.match_id, candidate_version: item.candidate_version,
      position_version: item.position_version, criteria_version: item.criteria_version,
      type: type.value, reported_by: reporter.value, reason: reasonField.hidden ? null : reason.value,
    };
    if (time.value) data.occurred_at = new Date(time.value).toISOString();
    const signature = JSON.stringify(data);
    if (pending?.signature !== signature) {
      pending = { signature, id: crypto.randomUUID() };
    }
    return api.write('match.recordFeedback', data, pending.id);
  };
  return el('details', { class: 'feedback-editor stack' }, el('summary', {}, '응답·결과 입력'),
    field('결과 유형', type), field('보고 주체', reporter), reasonField,
    field('발생 시각 (비우면 현재)', time), control('피드백 기록', save, 'primary'));
}

export function matchFeedback(item, api, control) {
  const editable = item.candidate.version === item.candidate_version && item.position.version === item.position_version;
  const timeline = item.feedback_timeline.map(event => {
    const current = event.candidate_version === item.candidate_version
      && event.position_version === item.position_version && event.criteria_version === item.criteria_version;
    return el('li', {},
      row(el('strong', {}, FEEDBACK_TYPES[event.type]), pill(FEEDBACK_REPORTERS[event.reported_by]),
        current ? null : pill('이전 버전')),
      el('p', { class: 'meta' },
        el('time', { datetime: event.occurred_at }, timestamp.format(new Date(event.occurred_at))),
        ' · 기록자 ' + event.recorded_by + ' · 후보 v' + event.candidate_version + ' / 공고 v' + event.position_version
        + ' · ' + event.criteria_version),
      event.reason ? el('p', {}, FEEDBACK_REASONS[event.reason]) : null);
  });
  return el('section', { class: 'summary stack' },
    row(el('h3', {}, '응답·결과 이력'), el('span', { class: 'meta' }, item.criteria_version)),
    timeline.length ? el('ul', { class: 'event-list feedback-timeline' }, timeline)
      : el('p', { class: 'meta' }, '기록된 응답·결과가 없습니다.'),
    editable ? editor(item, api, control)
      : el('p', { class: 'meta' }, '후보 또는 공고가 수정되었습니다. 새 매칭 버전이 만들어지면 결과를 기록할 수 있습니다.'),
  );
}
