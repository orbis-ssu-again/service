// 팀원 2의 진입점. 기업 계정은 자기 조직의 포지션만 공통 API에서 읽을 수 있다.
import { NOTICE_VERSION, confirmed, taxonomy, unanswered } from '../contract.js';
import { actions, el, heading, jsonDetail, notice, panel, row } from '../ui.js';
import {
  CHOICE_LABELS, disclosureNotes, parseStartDate, positionQuestions,
} from './position-intake.js';

const SKILL_LABELS = {
  java: 'Java', javascript: 'JavaScript', typescript: 'TypeScript', spring: 'Spring', nodejs: 'Node.js',
  python: 'Python', sql: 'SQL', react: 'React', docker: 'Docker', kotlin: 'Kotlin',
};
const FIELD_LABELS = {
  title: '포지션 이름', duties: '담당 업무', role: '직무', required_skills: '필수 기술', experience_months: '경력 범위',
  employment: '고용형태', work_mode: '근무 방식', region: '근무 지역', compensation: '보상', review_duties: '검토 필요 표현',
  start_by: '시작 시기', unknown_skills: '기술명',
};

let uid = 0;
const nextId = name => 'position-' + name + '-' + (uid += 1);

function field(label, control, hint) {
  return el('label', { class: 'form-field', for: control.id }, el('span', {}, label), control,
    hint ? el('span', { class: 'meta' }, hint) : null);
}

function select(name, kind, current) {
  const options = [el('option', { value: '' }, '선택 안 함')].concat(
    Object.entries(CHOICE_LABELS[kind]).map(([value, label]) => el('option', { value, selected: value === current }, label)));
  return el('select', { id: nextId(name), name }, options);
}

function input(name, value, attrs = {}) {
  return el('input', { id: nextId(name), name, value: value ?? '', ...attrs });
}

function checkboxGroup(legend, name, selected, disabled = []) {
  return el('fieldset', { class: 'skill-grid' }, el('legend', {}, legend),
    taxonomy.skills.map(skill => el('label', { class: 'checkbox-field' },
      el('input', { type: 'checkbox', name, value: skill, checked: selected.includes(skill), disabled: disabled.includes(skill) }),
      el('span', {}, SKILL_LABELS[skill] ?? skill))));
}

function startText(condition) {
  if (condition.status === 'confirmed') return condition.value;
  if (condition.status === 'undecided') return '미정';
  if (condition.status === 'negotiable') return '협의';
  return '';
}

function wholeNumber(value, label) {
  if (value === '') return null;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0) throw new Error(label + '은 0 이상의 정수로 입력해주세요.');
  return number;
}

// 화면 입력을 공통 포지션 필드 전체로 바꾼다. 저장 API는 전체 fields를 받는다.
export function fieldsFromForm(form, base) {
  const value = name => form.elements[name].value.trim();
  const checked = name => [...form.querySelectorAll('input[name="' + name + '"]:checked')].map(item => item.value);
  const choice = name => value(name) ? confirmed(value(name)) : unanswered();
  const fields = structuredClone(base);
  fields.status = value('status');
  fields.title = value('title');
  fields.duties = value('duties');
  fields.role = choice('role');
  fields.employment = choice('employment');
  fields.work_mode = choice('work_mode');
  fields.region = choice('region');

  const required = checked('required_skills');
  if (form.elements.no_required_skills.checked) fields.required_skills = { status: 'explicit_none' };
  else fields.required_skills = required.length ? confirmed(required) : unanswered();
  fields.preferred_skills = checked('preferred_skills').filter(skill => !required.includes(skill));

  const min = wholeNumber(value('experience_min'), '최소 경력');
  const max = wholeNumber(value('experience_max'), '최대 경력');
  if (min === null && max === null) fields.experience_months = unanswered();
  else {
    const months = { min: min ?? 0, max: max ?? min };
    if (months.min > months.max) throw new Error('경력 범위는 최소가 최대보다 크지 않게 입력해주세요.');
    fields.experience_months = confirmed(months);
  }

  fields.start_by = parseStartDate(value('start_by'));

  fields.compensation_public = form.elements.compensation_public.checked;
  const low = wholeNumber(value('compensation_min'), '최소 연봉');
  const high = wholeNumber(value('compensation_max'), '최대 연봉');
  if (low !== null || high !== null) {
    if (!low || !high || low > high) throw new Error('유효한 최소·최대 연봉을 입력해주세요.');
    fields.compensation = confirmed({ min: low, max: high });
  } else if (base.compensation.status === 'confirmed' || fields.compensation_public) {
    fields.compensation = unanswered();
  }
  const negotiable = value('compensation_negotiable');
  fields.compensation_negotiable = negotiable ? confirmed(negotiable === 'yes') : unanswered();
  return fields;
}

function stateLabel(draft) {
  if (draft.confirmed_version === draft.version) return ['확인 완료', 'pass'];
  if (draft.confirmed_version) return ['재확인 필요 · 확인한 버전 ' + draft.confirmed_version, 'needs_confirmation'];
  return draft.confirmation_issues.length ? ['보완 필요', 'needs_confirmation'] : ['초안', ''];
}

function positionForm(draft) {
  const f = draft.fields;
  const required = f.required_skills.status === 'confirmed' ? f.required_skills.value : [];
  const months = f.experience_months.status === 'confirmed' ? f.experience_months.value : null;
  const pay = f.compensation.status === 'confirmed' ? f.compensation.value : null;
  const negotiable = f.compensation_negotiable.status === 'confirmed' ? (f.compensation_negotiable.value ? 'yes' : 'no') : '';
  const status = el('select', { id: nextId('status'), name: 'status' },
    el('option', { value: 'open', selected: f.status === 'open' }, '채용 중'),
    el('option', { value: 'closed', selected: f.status === 'closed' }, '채용 종료'));
  const duties = el('textarea', { id: nextId('duties'), name: 'duties', class: 'plain', rows: '3' });
  duties.value = f.duties;
  return el('form', { class: 'position-form stack', onsubmit: event => event.preventDefault() },
    el('div', { class: 'grid' },
      field('포지션 이름', input('title', f.title, { maxlength: '160', placeholder: '예: 주니어 백엔드 개발자' })),
      field('채용 상태', status)),
    field('담당 업무', duties, '실제로 맡을 일을 적어주세요. 성별·나이 같은 조건은 추천 기준에 넣지 않습니다.'),
    el('div', { class: 'grid' },
      field('직무', select('role', 'role', f.role.value)),
      field('고용형태', select('employment', 'employment', f.employment.value))),
    checkboxGroup('필수 기술', 'required_skills', required),
    el('label', { class: 'checkbox-field' },
      el('input', { type: 'checkbox', name: 'no_required_skills', checked: f.required_skills.status === 'explicit_none' }),
      el('span', {}, '필수 기술 없음')),
    checkboxGroup('우대 기술', 'preferred_skills', f.preferred_skills),
    el('div', { class: 'grid' },
      field('최소 실무 경력(개월)', input('experience_min', months?.min, { type: 'number', min: '0', max: '36', step: '1' })),
      field('최대 실무 경력(개월)', input('experience_max', months?.max, { type: 'number', min: '0', max: '36', step: '1' }),
        '실무 3년 이하 포지션을 대상으로 합니다.')),
    el('div', { class: 'grid' },
      field('근무 방식', select('work_mode', 'mode', f.work_mode.value)),
      field('근무 지역', select('region', 'region', f.region.value), '완전 재택이면 비워도 됩니다.')),
    field('시작 시기', input('start_by', startText(f.start_by), { placeholder: 'YYYY-MM-DD 또는 미정' }),
      '정확한 날짜가 아니면(예: 내년 초) 미정으로 저장하고 확인 질문을 보여줍니다.'),
    el('fieldset', { class: 'stack' }, el('legend', {}, '보상'),
      el('label', { class: 'checkbox-field' },
        el('input', { type: 'checkbox', name: 'compensation_public', checked: f.compensation_public }),
        el('span', {}, '후보자에게 연봉 범위를 공개합니다')),
      el('div', { class: 'grid' },
        field('최소 연봉(원, 세전)', input('compensation_min', pay?.min, { type: 'number', min: '1', step: '1' })),
        field('최대 연봉(원, 세전)', input('compensation_max', pay?.max, { type: 'number', min: '1', step: '1' }),
          '비공개를 선택하면 입력한 금액을 내부 매칭에만 사용합니다.')),
      field('보상 협의 가능 여부', el('select', { id: nextId('negotiable'), name: 'compensation_negotiable' },
        el('option', { value: '', selected: negotiable === '' }, '미확인'),
        el('option', { value: 'yes', selected: negotiable === 'yes' }, '협의 가능'),
        el('option', { value: 'no', selected: negotiable === 'no' }, '협의 불가')))),
  );
}

function questionsPanel(draft) {
  const questions = positionQuestions(draft.fields, draft.confirmation_issues);
  if (!questions.length) return notice('보완할 항목이 없습니다. 현재 버전을 확정할 수 있습니다.');
  return el('section', { class: 'stack', 'aria-label': '보완 질문' },
    el('h3', {}, '보완 질문'),
    el('ul', {}, questions.map(item => el('li', {},
      el('strong', {}, (item.blocking ? '확정 전 필요 · ' : '확인 권장 · ') + (FIELD_LABELS[item.field] ?? item.field) + ' '),
      item.question))));
}

function statusPills(draft) {
  const [label, tone] = stateLabel(draft);
  const pills = [el('span', { class: 'pill ' + tone }, label), el('span', { class: 'meta' }, '버전 ' + draft.version)];
  pills.push(el('span', { class: 'pill' + (draft.company_name_consent ? ' pass' : ' needs_confirmation') },
    draft.company_name_consent ? '사명 공개 허용' : '사명 비공개 · 공개 선택 전'));
  for (const note of draft.fields.status === 'open' ? disclosureNotes(draft.fields) : []) {
    pills.push(el('span', { class: 'pill needs_confirmation' }, note.label));
  }
  if (draft.fields.status === 'closed') pills.push(el('span', { class: 'pill fail' }, '채용 종료 · 매칭 중단'));
  return row(...pills);
}

function editor(draft, api, control) {
  const form = positionForm(draft);
  const version = { version: draft.version, position_id: draft.id };
  const consent = decision => api.write('consent.record', { ...version, purpose: 'company_name', decision, notice_version: NOTICE_VERSION });
  const confirmedNow = draft.confirmed_version === draft.version;
  return panel(
    row(el('h2', {}, draft.fields.title || '제목이 없는 초안'), el('span', { class: 'meta' }, draft.company_name)),
    statusPills(draft),
    form,
    questionsPanel(draft),
    row(
      control('초안 저장', () => api.write('position.saveDraft', { ...version, fields: fieldsFromForm(form, draft.fields) }), 'primary'),
      control('현재 버전 확정', () => api.write('position.confirm', version)),
    ),
    el('section', { class: 'stack', 'aria-label': '사명 공개' },
      el('h3', {}, '사명 공개'),
      el('p', { class: 'meta' }, confirmedNow && draft.fields.status === 'open'
        ? '확정한 버전 기준으로 후보자에게 회사 이름을 보여줄지 선택합니다. 선택 전에는 비공개로 유지합니다.'
        : '채용 중인 포지션을 현재 버전으로 확정한 뒤 선택할 수 있습니다. 그전에는 비공개로 유지합니다.'),
      row(...(draft.company_name_consent
        ? [control('사명 공개 철회', () => api.write('protection.withdraw', { ...version, purpose: 'company_name' }), 'danger')]
        : [control('사명 공개 허용', () => consent('granted')), control('비공개 유지', () => consent('declined'))]))),
    api.pilot ? row(
      control('정정 요청', () => api.write('protection.request', { ...version, action: 'correction' })),
      control('공고 삭제 요청', () => api.write('protection.request', { ...version, action: 'deletion' }), 'danger')) : null,
    jsonDetail('저장된 구조화 필드 보기', draft.fields),
  );
}

export async function mount(root, { api }) {
  root.append(heading('기업 채용요청', '포지션별 필수 요건을 등록하고, 확인한 버전과 사명 공개 범위를 관리합니다.'));
  if (api.actor.role !== 'company') {
    root.append(notice('왼쪽에서 기업 합성 계정을 선택해주세요.'));
    return;
  }
  let selected;
  const feedback = el('div');
  const content = el('div', { class: 'stack' });
  root.append(feedback, content);
  const refresh = async () => {
    const positions = await api.read('position.list');
    if (!positions.some(item => item.id === selected)) selected = positions[0]?.id;
    const choose = el('select', { 'aria-label': '채용요청 선택' }, positions.map(item =>
      el('option', { value: item.id, selected: item.id === selected },
        (item.title || '제목이 없는 초안') + (item.status === 'closed' ? ' · 종료' : '') + ' · v' + item.version)));
    choose.addEventListener('change', async () => {
      selected = choose.value;
      try {
        await refresh();
      } catch (error) {
        feedback.replaceChildren(notice(error.message, true));
      }
    });
    const create = control('채용요청 추가', async () => {
      const draft = await api.write('position.create');
      selected = draft.id;
    }, 'primary');
    const components = [panel(row(choose, create),
      el('p', { class: 'meta' }, '포지션마다 따로 등록해주세요. 이 계정에서는 자기 회사의 채용요청만 보입니다.'))];
    if (selected) components.push(editor(await api.read('position.readDraft', { position_id: selected }), api, control));
    content.replaceChildren(...components);
  };
  const control = actions(root, feedback, refresh);
  await refresh();
}
