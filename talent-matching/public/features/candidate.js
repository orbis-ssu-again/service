import { confirmed, taxonomy } from '../contract.js';
import { action, alertFor, el, heading, notice, panel, pill, row } from '../ui.js';

const labels = {
  intent: '구직 의향', roles: '희망 직무', skills: '기술', preferred_skills: '활용 희망 기술 순서',
  experience_months: '실무 개월 수', work_modes: '희망 근무 방식', available_from: '입사 가능일',
  employment: '희망 고용 형태', regions: '희망 근무 지역', excluded_org_ids: '제외 기업',
  compensation: '희망 연봉',
  prior_position_ids: '이미 지원한 포지션', evidence: '프로젝트에서 직접 한 작업',
  active: '구직 중', inactive: '구직하지 않음', undecided: '미정', unanswered: '미응답',
  confirmed: '값 입력', negotiable: '협의 가능', no_preference: '선호 없음', not_applicable: '해당 사항 없음',
  declined: '응답 거절', explicit_none: '해당 없음', partial: '부분 확인', conflict: '추가 확인 필요',
  frontend: '프론트엔드', backend: '백엔드', fullstack: '풀스택', app: '앱', data_ai: '데이터·AI', other: '기타',
  permanent: '정규직', contract: '계약직', intern: '인턴', conversion_intern: '채용 연계 인턴',
  onsite: '출근', hybrid: '하이브리드', remote: '원격', seoul: '서울', pangyo: '판교', gyeonggi: '경기', incheon: '인천',
  java: 'Java', javascript: 'JavaScript', typescript: 'TypeScript', spring: 'Spring', nodejs: 'Node.js',
  python: 'Python', sql: 'SQL', react: 'React', docker: 'Docker', kotlin: 'Kotlin',
};

const labelFor = value => labels[value] ?? value;
const select = (choices, value, name) => el('select', { 'aria-label': name },
  choices.map(choice => el('option', { value: choice, selected: choice === value }, labelFor(choice))));
const parts = text => text.split(',').map(value => value.trim()).filter(Boolean);
const format = value => Array.isArray(value) ? value.map(labelFor).join(', ') || '선택 없음' : labelFor(value);
const viewCondition = field => field.status === 'confirmed' ? format(field.value) : labelFor(field.status);

function conditionControl(key, condition, options, input, read) {
  const status = select([...new Set(['unanswered', ...options, condition.status])], condition.status, labels[key] + ' 상태');
  const values = el('div', { hidden: status.value !== 'confirmed' }, input);
  status.addEventListener('change', () => { values.hidden = status.value !== 'confirmed'; });
  return {
    node: el('fieldset', { class: 'stack' }, el('legend', {}, labels[key]), status, values),
    read: () => status.value === 'confirmed' ? confirmed(read()) : { status: status.value },
  };
}

function multipleControl(key, condition, choices) {
  const selected = condition.value ?? [];
  const options = choices.map(value => el('input', { type: 'checkbox', value, checked: selected.includes(value) }));
  return conditionControl(key, condition, ['confirmed', 'undecided', 'no_preference', 'explicit_none'],
    row(...options.map(option => el('label', { class: 'row' }, option, labelFor(option.value)))),
    () => options.filter(option => option.checked).map(option => option.value));
}

function scalarControl(key, condition, attrs, read, options = ['confirmed', 'undecided']) {
  const input = el('input', { 'aria-label': labels[key], value: condition.value ?? '', ...attrs });
  return conditionControl(key, condition, options, el('label', { class: 'form-field' }, input), () => read(input));
}

function compensationControl(condition) {
  const input = (label, value) => el('label', { class: 'form-field' }, label,
    el('input', { type: 'number', value, min: 1, max: 1000000000, step: 1, required: true }));
  const min = input('최소 연봉(원, 세전)', condition.value?.min);
  const max = input('최대 연봉(원, 세전)', condition.value?.max);
  return conditionControl('compensation', condition, ['confirmed', 'no_preference', 'undecided'], [min, max], () => {
    const low = min.querySelector('input');
    const high = max.querySelector('input');
    if (!low.checkValidity() || !high.checkValidity() || low.valueAsNumber > high.valueAsNumber) {
      throw new Error('희망 최소·최대 연봉 범위를 확인해주세요.');
    }
    return { min: low.valueAsNumber, max: high.valueAsNumber };
  });
}

function projectEditor(evidence, onChange) {
  const list = el('div', { class: 'stack' });
  const entries = new Map();
  const addButton = action('프로젝트 작업 추가', () => {
    const entry = add({ id: 'work-' + crypto.randomUUID(), skills: [], description: '' });
    onChange();
    entry.focus();
  });
  function add(item) {
    const description = el('textarea', { rows: 3, maxlength: 1500 });
    description.value = item.description;
    const skills = el('input', { type: 'text', value: item.skills.join(', '), placeholder: '예: Java, JS' });
    const details = el('fieldset', { class: 'stack' }, el('legend', {}, '프로젝트 작업'),
      el('label', { class: 'form-field' }, '직접 맡은 작업', description),
      el('label', { class: 'form-field' }, '사용한 기술 (쉼표로 구분)', skills),
      row(action('이 작업 삭제', () => {
        entries.delete(item.id);
        details.remove();
        addButton.disabled = false;
        onChange();
        addButton.focus();
      })));
    entries.set(item.id, { description, skills });
    list.append(details);
    addButton.disabled = entries.size >= 10;
    return description;
  }
  evidence.forEach(add);
  return {
    node: el('section', { class: 'stack' }, el('h3', {}, labels.evidence), list, row(addButton)),
    read: () => Array.from(entries, ([id, inputs]) => ({
      id, description: inputs.description.value.trim(), skills: parts(inputs.skills.value),
    })),
  };
}

function buildEditor(fields, onChange, onSave) {
  const intent = select(['undecided', 'active', 'inactive'], fields.intent, labels.intent);
  const preferred = el('input', { type: 'text', value: fields.preferred_skills.join(', '), placeholder: '예: Java, SQL' });
  const skills = scalarControl('skills', { ...fields.skills, value: fields.skills.value?.join(', ') },
    { type: 'text', placeholder: '예: Java, JS, Spring Boot' }, input => parts(input.value),
    ['confirmed', 'undecided', 'explicit_none']);
  const fieldsByControl = {
    roles: multipleControl('roles', fields.roles, taxonomy.role),
    skills,
    experience_months: scalarControl('experience_months', fields.experience_months,
      { type: 'number', min: 0, max: 720, step: 1 }, input => {
        if (input.validity.badInput || (input.value !== '' && !input.checkValidity())) {
          throw new Error('실무 개월 수를 0~720 사이의 정수로 입력해주세요.');
        }
        return input.value === '' ? undefined : input.valueAsNumber;
      }),
    work_modes: multipleControl('work_modes', fields.work_modes, taxonomy.mode),
    available_from: scalarControl('available_from', fields.available_from, { type: 'date' }, input => input.value),
    employment: multipleControl('employment', fields.employment, taxonomy.employment),
    regions: multipleControl('regions', fields.regions, taxonomy.region),
    compensation: compensationControl(fields.compensation),
  };
  for (const key of ['excluded_org_ids', 'prior_position_ids']) {
    fieldsByControl[key] = scalarControl(key, { ...fields[key], value: fields[key].value?.join(', ') },
      { type: 'text', placeholder: '식별자를 쉼표로 구분' }, input => parts(input.value),
      ['explicit_none', 'confirmed']);
  }
  const projects = projectEditor(fields.evidence, onChange);
  const save = el('button', { type: 'submit', class: 'primary' }, '초안 저장');
  const editable = el('fieldset', { class: 'stack candidate-editable' },
    el('legend', {}, '프로필 입력'),
    el('label', { class: 'form-field' }, labels.intent, intent),
    el('div', { class: 'grid' }, Object.values(fieldsByControl).map(control => control.node)),
    el('label', { class: 'form-field' }, labels.preferred_skills + ' (쉼표로 구분, 선택)', preferred),
    projects.node, row(save));
  const form = el('form', { class: 'stack', novalidate: true, oninput: onChange, onchange: onChange, onsubmit: event => {
    event.preventDefault();
    onSave(() => {
      const evidence = projects.read();
      if (evidence.some(item => !item.description)) throw new Error('추가한 프로젝트에 직접 맡은 작업을 입력해주세요.');
      return {
        ...fields, intent: intent.value,
        ...Object.fromEntries(Object.entries(fieldsByControl).map(([key, control]) => [key, control.read()])),
        preferred_skills: parts(preferred.value), evidence,
      };
    });
  } }, editable);

  return {
    node: form,
    sync: ({ busy, consent }) => {
      editable.disabled = busy;
      save.disabled = !consent;
    },
  };
}

function savedProfile(draft) {
  const { fields } = draft;
  const details = ['roles', 'skills', 'experience_months', 'work_modes', 'available_from',
    'employment', 'regions', 'compensation', 'excluded_org_ids', 'prior_position_ids'];
  return el('div', { class: 'stack' },
    el('dl', {},
      el('dt', {}, labels.intent), el('dd', {}, labelFor(fields.intent)),
      details.flatMap(key => [
        el('dt', {}, labels[key]),
        el('dd', {}, key === 'compensation' && fields.compensation.status === 'confirmed'
          ? Object.values(fields.compensation.value).map(value => value.toLocaleString('ko-KR') + '원').join(' ~ ')
          : viewCondition(fields[key]) + (key === 'experience_months' && fields[key].status === 'confirmed' ? '개월' : '')),
      ]),
      el('dt', {}, labels.preferred_skills), el('dd', {}, format(fields.preferred_skills))),
    fields.evidence.length
      ? el('ul', {}, fields.evidence.map(item => el('li', {}, item.description,
        item.skills.length ? ' · ' + format(item.skills) : '')))
      : el('p', { class: 'meta' }, '저장된 프로젝트 작업 없음'));
}

export async function mount(root, { api }) {
  root.append(heading('구직자 프로필', '희망 조건과 직접 한 일을 저장하고, 확인한 프로필로 내부 매칭에 참여할 수 있습니다.'));
  if (api.actor.role !== 'candidate') {
    root.append(notice('왼쪽에서 구직자 합성 계정을 선택해주세요.'));
    return;
  }

  const feedback = el('div', { class: 'feedback', 'aria-live': 'polite' });
  const collection = el('div');
  const editorHost = el('div');
  const summary = el('div');
  root.append(feedback, collection, editorHost, summary);
  let draft = await api.read('candidate.readDraft');
  let busy = false;
  let dirty = false;
  let pending;
  let editor;

  const markDirty = () => {
    if (dirty) return;
    dirty = true;
    renderStatus();
  };

  function renderStatus() {
    const current = draft.confirmed_version === draft.version;
    const canConfirm = draft.collection_consent && !current && !dirty && !draft.confirmation_issues.length;
    const canChoose = draft.collection_consent && current && !dirty && draft.fields.intent === 'active';
    const version = { version: draft.version };
    const consent = (purpose, decision) => write('consent.record', { ...version, purpose, decision, notice_version: api.noticeVersion });
    const withdraw = purpose => write('protection.withdraw', { ...version, purpose });
    const button = (label, handler, style, enabled = true) => {
      const control = action(label, handler, style);
      control.disabled = busy || !enabled;
      return control;
    };
    editor.sync({ busy, consent: draft.collection_consent });
    collection.replaceChildren(panel(
      el('h2', {}, '수집·이용 선택'),
      el('p', { class: 'meta' }, '프로필 저장과 관리를 위한 선택입니다. 내부 매칭 참여는 정리본 확인 후 따로 선택합니다.'),
      api.pilot ? el('p', { class: 'meta' }, '파일럿 운영자는 프로필과 접속 정보를 관리합니다. 기업 제공 항목은 매칭별로 직접 선택할 수 있으며, 아래에서 정정이나 삭제를 요청할 수 있습니다.') : null,
      row(pill(draft.collection_consent ? '수집·이용 동의' : '수집·이용 미동의'),
        draft.collection_consent
          ? button('수집·이용 철회', () => withdraw('collection'), 'danger')
          : button('수집·이용 허용', () => consent('collection', 'granted'), 'primary')),
    ));
    summary.replaceChildren(panel(
      row(el('h2', {}, '저장된 프로필 정리본'), pill('버전 ' + draft.version),
        pill(current ? '확인 완료' : draft.confirmed_version ? '재확인 필요' : '미확인')),
      dirty ? notice('수정한 입력값을 저장하면 새 정리본을 확인할 수 있습니다.') : null,
      draft.confirmation_issues.length
        ? notice('저장된 프로필의 보완 항목 · ' + draft.confirmation_issues.map(labelFor).join(', ')) : null,
      savedProfile(draft),
      row(button('현재 버전 확인', () => write('candidate.confirm', version), 'primary', canConfirm)),
      el('h3', {}, '내부 매칭 참여'),
      row(pill(draft.internal_match_consent ? '내부 매칭 동의' : '내부 매칭 미동의'),
        pill(draft.handoff === 'received' ? '내부 매칭 인계 완료' : '내부 매칭 인계 대기')),
      !canChoose && !draft.internal_match_consent
        ? el('p', { class: 'meta' }, '구직 중으로 저장하고 현재 버전의 정리본을 확인하면 참여 여부를 선택할 수 있습니다.') : null,
      row(...(draft.internal_match_consent
        ? [button('내부 매칭 철회', () => withdraw('internal_match'), 'danger')]
        : [
          button('내부 매칭 참여', () => consent('internal_match', 'granted'), 'primary', canChoose),
          button('참여하지 않음', () => consent('internal_match', 'declined'), '', canChoose),
        ])),
      row(button('정정 요청 접수', () => write('protection.request', { ...version, action: 'correction' })),
        button('삭제 요청 접수', () => write('protection.request', { ...version, action: 'deletion' }))),
    ));
  }

  function replaceEditor() {
    dirty = false;
    editor = buildEditor(draft.fields, markDirty, read => write('candidate.saveDraft',
      () => ({ version: draft.version, fields: read() })));
    editorHost.replaceChildren(panel(editor.node));
  }

  async function write(operation, input) {
    if (busy) return;
    busy = true;
    renderStatus();
    feedback.replaceChildren();
    try {
      const args = typeof input === 'function' ? input() : input;
      const signature = JSON.stringify([operation, args]);
      if (pending?.signature !== signature) pending = { signature, id: crypto.randomUUID() };
      const saved = await api.write(operation, args, pending.id);
      const latest = await api.read('candidate.readDraft');
      const preserveEditor = operation !== 'candidate.saveDraft' && latest.version === draft.version;
      draft = latest;
      pending = undefined;
      if (!preserveEditor) replaceEditor();
      const message = operation === 'consent.record' && saved.decision === 'declined'
        ? '내부 매칭에 참여하지 않겠다는 선택을 기록했습니다.' : '처리되었습니다.';
      feedback.append(notice(message));
    } catch (error) {
      if (error.details?.fields) error.details = { ...error.details, fields: error.details.fields.map(labelFor) };
      feedback.append(alertFor(error));
      if (error.code === 'STALE_VERSION') {
        const reload = action('최신 정리본 불러오기', async () => {
          if (busy) return;
          if (dirty && !window.confirm('저장하지 않은 입력값이 있습니다. 최신 정리본을 불러올까요?')) return;
          busy = true;
          reload.disabled = true;
          renderStatus();
          try {
            draft = await api.read('candidate.readDraft');
            pending = undefined;
            replaceEditor();
            feedback.replaceChildren(notice('최신 정리본을 불러왔습니다.'));
          } catch (reloadError) {
            feedback.prepend(alertFor(reloadError));
          } finally {
            busy = false;
            reload.disabled = false;
            renderStatus();
          }
        });
        feedback.append(reload);
      }
    } finally {
      busy = false;
      renderStatus();
    }
  }

  replaceEditor();
  renderStatus();
}
