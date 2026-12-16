import { billingOperation } from '../api-client.js';
import { alertFor, el, heading, notice, panel } from '../ui.js';

const storageKey = 'orbis-billing-management';
const codePattern = /^([a-f0-9-]{36})\.([a-f0-9]{64})$/;
const won = amount => amount.toLocaleString('ko-KR')+'원';
const date = value => new Intl.DateTimeFormat('ko-KR', { dateStyle: 'long', timeZone: 'Asia/Seoul' }).format(value);
const labels = {
  awaiting_card: '카드 인증 대기', awaiting_payment: '결제 확인 중', active: '구독 중',
  cancelled: '자동 갱신 해지', payment_failed: '카드 승인 실패', review: '결제 확인 필요',
};
let sdk;

function savedCode() {
  try { return localStorage.getItem(storageKey) ?? ''; } catch { return ''; }
}

function keepCode(value) {
  try { localStorage.setItem(storageKey, value); } catch { /* The code is also shown for manual recovery. */ }
}

function authFrom(code) {
  const match = code.trim().match(codePattern);
  if (!match) throw new Error('접수 후 받은 구독 관리 코드 전체를 입력해주세요.');
  return { application_id: match[1], management_code: match[2] };
}

function tossSdk() {
  sdk ??= new Promise((resolve, reject) => {
    const script = el('script', {
      src: 'https://js.tosspayments.com/v2/standard',
      onload: () => typeof window.TossPayments === 'function'
        ? resolve(window.TossPayments) : reject(new Error('카드 인증을 시작할 수 없습니다.')),
      onerror: () => reject(new Error('카드 인증창을 불러오지 못했습니다. 잠시 후 다시 시도해주세요.')),
    });
    document.head.append(script);
  }).catch(error => { sdk = undefined; throw error; });
  return sdk;
}

export async function showCheckout(root, application, planPromise) {
  const plan = await planPromise;
  if (!plan || !root.isConnected) return;
  const manageLink = el('a', { href: '/subscribe?manage=1' }, '구독 상태 확인 및 해지');
  const existing = savedCode();
  const secret = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('');
  const code = existing.startsWith(application.id + '.') ? existing : application.id + '.' + secret;
  const agreed = el('input', { type: 'checkbox', required: true });
  const button = el('button', { type: 'submit', class: 'primary' }, '카드 인증하고 월 구독 시작');
  const feedback = el('div');
  const form = el('form', { class: 'stack', onsubmit: async event => {
    event.preventDefault();
    if (button.disabled) return;
    feedback.replaceChildren();
    button.disabled = true;
    try {
      const address = location.origin + '/subscribe';
      const { customer_key: customerKey, status } = await billingOperation('start', {
        ...authFrom(code), amount: plan.amount, terms_url: plan.termsUrl, agreed: agreed.checked,
      });
      keepCode(code);
      if(savedCode()!==code) throw new Error('카드 인증 후 구독을 확인하려면 이 브라우저에서 사이트 데이터 저장을 허용해 주세요.');
      if (status !== 'awaiting_card') {
        location.assign('/subscribe?manage=1');
        return;
      }
      const TossPayments = await tossSdk();
      await TossPayments(plan.clientKey).payment({ customerKey }).requestBillingAuth({
        method: 'CARD', successUrl: address + '?payment=success', failUrl: address + '?payment=fail',
      });
    } catch (error) {
      feedback.append(alertFor(error instanceof Error && error.name !== 'TossPaymentsError'
        ? error : new Error('카드 인증을 완료하지 못했습니다. 다시 시도해주세요.')));
    } finally {
      button.disabled = false;
    }
  } },
    el('p', {}, '카드 인증 후 첫 결제가 진행되고, 매월 ' + won(plan.amount) + '이 자동 결제됩니다.'),
    plan.mode === 'test' ? notice('테스트 결제 환경입니다.') : null,
    el('a', { href: plan.termsUrl, target: '_blank', rel: 'noopener noreferrer' }, '구독 및 해지 약관'),
    el('label', { class: 'checkbox-field' }, agreed, '월 결제 금액과 자동 갱신, 해지 조건을 확인하고 동의합니다.'),
    el('details', {},
      el('summary', {}, '카드 인증용 관리 코드'),
      el('label', { class: 'form-field' }, '구독 관리 코드',
        el('input', { type: 'text', value: code, readonly: true, autocomplete: 'off' }))),
    button, feedback);
  root.append(panel(el('h3', {}, '월 구독 ' + won(plan.amount)), form, manageLink));
}

export function mountBillingManagement(root, params) {
  const byAccount = document.body.dataset.google === 'true';
  const result = el('div', { class: 'stack' });
  const feedback = el('div');
  const input = el('input', { autocomplete: 'off', type: 'password', required: true, value: savedCode() });
  const statusButton = el('button', { type: 'submit' }, '구독 상태 확인');
  const returned = params.get('payment') === 'success' ? {
    auth_key: params.get('authKey'), customer_key: params.get('customerKey'),
  } : null;
  if (params.has('payment')) history.replaceState(null, '', '/subscribe?manage=1');
  if (params.get('payment') === 'fail') feedback.append(notice('카드 인증이 완료되지 않았습니다. 다시 신청 화면에서 진행해주세요.', true));

  async function check() {
    if (statusButton.disabled) return;
    statusButton.disabled = true;
    feedback.replaceChildren();
    try {
      const auth = byAccount && !returned?.auth_key ? null : authFrom(input.value);
      feedback.append(notice('결제 상태를 확인하고 있습니다.'));
      const data = returned?.auth_key
        ? await billingOperation('confirm', { ...auth, ...returned })
        : auth ? await billingOperation('status', auth) : await billingOperation('mine',{});
      if (returned) returned.auth_key = null;
      if (auth) keepCode(input.value.trim());
      feedback.replaceChildren();
      render(data, byAccount ? {customer_key:data.customer_key} : auth);
    } catch (error) {
      feedback.replaceChildren(alertFor(error));
    } finally {
      statusButton.disabled = false;
    }
  }

  function render(data, auth) {
    const confirmation = el('details', {},
      el('summary', {}, '자동 갱신 해지'),
      el('p', {}, '다음 자동 결제를 중지합니다. 결제한 이용 기간은 만료일까지 사용할 수 있습니다.'),
      el('button', { type: 'button', onclick: async event => {
        event.target.disabled = true;
        feedback.replaceChildren();
        try { render(await billingOperation('cancel', auth), auth); }
        catch (error) { feedback.append(alertFor(error)); event.target.disabled = false; }
      } }, '자동 갱신 중지'));
    result.replaceChildren(panel(
      el('h2', {}, labels[data.status] ?? data.status),
      el('p', {}, '월 이용료 ' + won(data.amount)),
      data.mode === 'test' ? notice('테스트 결제 환경입니다.') : null,
      data.next_charge_at ? el('p', {}, '다음 결제일 ' + date(data.next_charge_at)) : null,
      data.paid_until ? el('p', {}, '이용 종료일 ' + date(data.paid_until)) : null,
      data.payments.length ? el('ul', {}, data.payments.map(payment =>
        el('li', {}, date(payment.paid_at) + ' · ' + won(payment.amount) + ' · 주문 ' + payment.id,
          payment.receipt_url ? el('a', { href: payment.receipt_url, target: '_blank', rel: 'noopener noreferrer' }, ' 영수증') : null))) : null,
      data.paid_until > Date.now() && data.payments.length ? el('a',{href:'/recommend'},'최근 추천 모두 보기') : null,
      data.status === 'cancelled' ? null : confirmation,
    ));
  }

  if (byAccount) {
    root.replaceChildren(heading('구독 관리', 'Google 계정에 연결된 결제 내역과 다음 결제일을 확인하세요.'),
      el('a',{href:'/subscribe'},'구독 화면으로 돌아가기'), feedback, result);
    if (document.body.dataset.member !== 'true') {
      root.append(el('a',{href:'/login?next=%2Fsubscribe'},'Google 로그인'));
    } else if (params.get('payment') !== 'fail') {
      statusButton.onclick = () => void check();
      root.append(statusButton);
      void check();
    }
    return;
  }
  root.replaceChildren(heading('구독 관리', '관리 코드로 결제 내역을 확인하고 다음 자동 결제를 중지할 수 있습니다.'),
    panel(el('form', { class: 'stack', onsubmit: event => { event.preventDefault(); void check(); } },
      el('label', { class: 'form-field' }, '구독 관리 코드', input), statusButton),
    el('a', { href: '/subscribe' }, '구독 신청으로 돌아가기')), feedback, result);
  if (input.value && params.get('payment') !== 'fail') void check();
}
