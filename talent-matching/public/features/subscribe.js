import { billingPlan, submitSubscription } from '../api-client.js';
import { alertFor, el } from '../ui.js';
import { showCheckout } from './billing.js';

function field(label, name, attrs) {
  return el('label', { class: 'form-field' }, el('span', {}, label),
    el('input', { id: name, name, required: true, ...attrs }));
}

function terms() {
  return el('dl', { class: 'plan-terms' },
    el('div', {}, el('dt', {}, '맞춤 추천'), el('dd', {}, '희망 직무와 경력에 맞는 스타트업 채용 기회')),
    el('div', {}, el('dt', {}, '월 구독'), el('dd', {}, '월 단위 갱신과 구독 관리')),
  );
}

export function mount(root, { pilot = false } = {}) {
  const plan = pilot ? billingPlan().catch(() => null) : Promise.resolve(null);
  const managementLink = el('a', { href: '/subscribe?manage=1', hidden: true }, '구독 상태 확인 및 해지');
  void plan.then(value => { managementLink.hidden = !value; });
  const result = el('div', { class: 'feedback' });
  const button = el('button', { type: 'submit', class: 'primary apply-button' }, '구독 상담 신청');
  const form = el('form', { class: 'stack', 'aria-describedby': 'application-note' },
    field('이름', 'name', { maxlength: 80, autocomplete: 'name' }),
    field('이메일', 'email', { type: 'email', maxlength: 160, autocomplete: 'email' }),
    field('희망 직무', 'desired_role', { maxlength: 160, placeholder: '예: 주니어 백엔드 개발자' }),
    el('label', { class: 'checkbox-field' },
      el('input', { name: 'agreed', type: 'checkbox', required: true }),
      '구독 상담을 위해 입력한 정보를 접수하는 데 동의합니다.'),
    button,
    el('p', { class: 'meta', id: 'application-note' }, pilot
      ? '신청은 무료이며, 담당자가 이메일로 상담을 안내합니다.'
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
    const request = { name: values.get('name'), email: values.get('email'), desired_role: values.get('desired_role'),
      agreed: values.get('agreed') === 'on' };
    const signature = JSON.stringify(request);
    if (pending?.signature !== signature) pending = { signature, id: crypto.randomUUID() };
    try {
      const application = await submitSubscription(request, pending.id);
      const completed = el('section', { class: 'subscription-confirmation stack', role: 'status', tabindex: '-1' },
        el('span', { class: 'confirmation-mark', 'aria-hidden': 'true' }, '✓'),
        el('h3', {}, '구독 상담 신청을 접수했습니다'),
        el('p', {}, '접수 번호 ' + application.id.slice(0, 8)),
        el('p', {}, pilot ? '담당자가 입력하신 이메일로 연락드립니다.' : '이 데모의 신청은 로컬에 기록됩니다.'),
      );
      formArea.replaceChildren(completed);
      completed.focus();
      if (pilot) void showCheckout(formArea, application, plan);
    } catch (error) {
      result.append(alertFor(error));
      button.textContent = '구독 상담 신청';
      button.disabled = false;
    }
  });

  root.append(el('div', { class: 'subscription-layout' },
    el('section', { class: 'subscription-story' },
      el('div', { class: 'story-copy' },
        el('h1', {}, '내게 맞는 다음', el('br'), el('span', {}, '일자리를 찾으세요.')),
        el('p', {}, '취업이나 이직을 준비 중이라면, 희망 직무와 경력에 맞는 스타트업 채용 기회를 추천받으세요.')),
      el('img', { src: '/startup-team.jpg', alt: '회의 테이블에서 다음 작업을 논의하는 스타트업 팀', width: '1280', height: '853' })),
    el('section', { class: 'panel subscription-form stack' },
      el('header', { class: 'stack' },
        el('h2', {}, '구직자 구독 신청'),
        el('p', {}, '희망 직무와 상담 안내를 받을 이메일을 알려주세요.')),
      formArea,
      terms(), managementLink),
  ));
}
