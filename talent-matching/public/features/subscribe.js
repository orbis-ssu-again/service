import { billingPlan, submitSubscription } from '../api-client.js';
import { alertFor, el } from '../ui.js';
import { roles } from './recommend.js';
import { showCheckout } from './billing.js';

function field(label, name, attrs) {
  return el('label', { class: 'form-field' }, el('span', {}, label),
    el('input', { id: name, name, required: true, ...attrs }));
}

export function mount(root, { pilot = false } = {}) {
  const plan = pilot ? billingPlan().catch(() => null) : Promise.resolve(null);
  const managementLink = el('a', { href: '/subscribe?manage=1', hidden: true }, '구독 상태 확인 및 해지');
  void plan.then(value => { managementLink.hidden = !value; });
  const result = el('div', { class: 'feedback' });
  const button = el('button', { type: 'submit', class: 'primary apply-button' }, '무료 상담 신청하기');
  const form = el('form', { class: 'stack', 'aria-describedby': 'application-note' },
    field('이름', 'name', { placeholder:'이름을 입력해 주세요', maxlength: 80, autocomplete: 'name' }),
    field('이메일', 'email', { type: 'email', placeholder:'name@example.com', maxlength: 160, autocomplete: 'email' }),
    field('희망 직무', 'desired_role', { maxlength: 160, placeholder: '예: 주니어 백엔드 개발자' }),
    el('label', { class: 'checkbox-field' },
      el('input', { name: 'agreed', type: 'checkbox', required: true }),
      '이름·이메일·희망 직무를 구독 상담 및 맞춤 공고 이메일 안내에 사용하는 데 동의합니다.'),
    button,
    el('p', { class: 'meta', id: 'application-note' }, pilot
      ? '상담 신청 시 결제는 진행되지 않습니다.'
      : '현재는 로컬 데모입니다. 테스트 정보만 입력해 주세요.'),
  );
  const role = new URLSearchParams(location.search).get('role');
  const jobsLink = '/jobs' + (roles.includes(role) ? '?role='+encodeURIComponent(role) : '');
  if (roles.includes(role)) form.elements.desired_role.value = role;
  const back = el('a',{href:jobsLink},'채용 공고 보기');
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
        el('h2', {}, '상담 신청을 접수했습니다'),
        el('p', {}, '접수 번호 ' + application.id.slice(0, 8)),
        el('p', {}, pilot ? '담당자가 입력하신 이메일로 연락드립니다.' : '이 데모의 신청은 로컬에 기록됩니다.'),
      );
      back.href = roles.includes(request.desired_role) ? '/jobs?role=' + encodeURIComponent(request.desired_role) : '/jobs';
      root.querySelector('header p').hidden = true;
      formArea.replaceChildren(completed);
      completed.focus();
      if (pilot) void showCheckout(formArea, application, plan);
    } catch (error) {
      result.append(alertFor(error));
      button.textContent = '무료 상담 신청하기';
      button.disabled = false;
    }
  });

  root.append(el('section', {class:'subscription-form stack'},
    el('header', {class:'stack'},
      el('img',{src:'/letter.svg',width:78,height:70,alt:''}),
      el('h1',{},'구독 상담 신청'),
      el('p',{},'희망 직무를 알려주시면 담당자가 이메일로 맞춤 공고 구독 방법을 안내해 드립니다.')),
    formArea,
    el('div',{class:'form-links'},back,managementLink)));
}
