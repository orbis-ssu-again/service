import { submitSubscription } from '../api-client.js';
import { alertFor, el } from '../ui.js';

function field(label, name, attrs) {
  return el('label', { class: 'form-field', for: name }, el('span', {}, label),
    el('input', { id: name, name, required: true, ...attrs }));
}

function terms() {
  return el('dl', { class: 'plan-terms' },
    el('div', {}, el('dt', {}, '첫 매칭 제안'), el('dd', {}, '무료')),
    el('div', {}, el('dt', {}, '채용 성공 수수료'), el('dd', {}, '실제 입사 후 기업에 약정 요율로 청구')),
    el('div', {}, el('dt', {}, '월 구독'), el('dd', {}, '지속 추천과 응답·면접 관리 · 요금 협의')),
  );
}

export async function mount(root, { api } = {}) {
  const prefs = api ? await api.read('pilot.preferences') : null;
  const result = el('div', { class: 'feedback' });
  const button = el('button', { type: 'submit', class: 'primary apply-button' }, '구독 상담 신청');
  const form = el('form', { class: 'stack', 'aria-describedby': 'demo-application-note' },
    field('기업명', 'company', { maxlength: 100, autocomplete: 'organization', placeholder: '예: 모래소프트' }),
    field('담당자 이메일', 'email', { type: 'email', maxlength: 160, autocomplete: 'email',
      ...(prefs ? { value: prefs.email, readonly: true } : { placeholder: 'recruiting@example.invalid' }) }),
    field('채용할 포지션', 'position', { maxlength: 160, placeholder: '예: 주니어 백엔드 개발자' }),
    el('label', { class: 'checkbox-field' },
      el('input', { name: 'agreed', type: 'checkbox', required: true }),
      '구독 상담을 위해 입력한 정보를 접수하는 데 동의합니다.'),
    button,
    el('p', { class: 'meta', id: 'demo-application-note' }, api
      ? '운영자가 등록된 이메일로 상담 일정을 안내합니다.'
      : '현재는 로컬 데모입니다. 테스트 정보만 입력해 주세요.'),
  );
  const formArea = el('div', { class: 'stack' }, form, result);
  let pending;
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (button.disabled) return;
    button.disabled = true;
    button.textContent = '신청 접수 중';
    result.replaceChildren();
    const values = new FormData(form);
    const request = { company: values.get('company'), email: values.get('email'), position: values.get('position'),
      agreed: values.get('agreed') === 'on' };
    const signature = JSON.stringify(request);
    if (pending?.signature !== signature) pending = { signature, id: crypto.randomUUID() };
    try {
      const application = api ? await api.write('subscription.apply', request, pending.id) : await submitSubscription(request, pending.id);
      const completed = el('section', { class: 'subscription-confirmation stack', role: 'status', tabindex: '-1' },
        el('span', { class: 'confirmation-mark', 'aria-hidden': 'true' }, '✓'),
        el('h3', {}, '구독 상담 신청을 접수했습니다'),
        el('p', {}, '접수 번호 ' + application.id.slice(0, 8)),
        el('p', {}, api ? '운영자가 접수 내역을 확인합니다.' : '이 데모의 신청은 로컬에 기록됩니다.'),
      );
      formArea.replaceChildren(completed);
      completed.focus();
    } catch (error) {
      result.append(alertFor(error));
      button.textContent = '구독 상담 신청';
      button.disabled = false;
    }
  });

  root.append(el('div', { class: 'subscription-layout' },
    el('section', { class: 'subscription-story' },
      el('div', { class: 'story-copy' },
        el('h1', {}, '팀에 맞는 다음', el('br'), el('span', {}, '동료를 찾으세요.')),
        el('p', {}, '채용 조건과 구직 의향이 맞는 후보를 찾아 제안하고, 실제 면접까지 이어질 수 있도록 돕습니다.')),
      el('img', { src: '/startup-team.jpg', alt: '회의 테이블에서 다음 작업을 논의하는 스타트업 팀', width: '1280', height: '853' })),
    el('section', { class: 'panel subscription-form stack' },
      el('header', { class: 'stack' },
        el('h2', {}, '기업 구독 신청'),
        el('p', {}, '팀과 채용할 포지션을 알려주세요.')),
      formArea,
      terms()),
  ));
}
