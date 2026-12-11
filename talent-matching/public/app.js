import { listAccounts, pilotSession, pilotSignIn, signIn, siteStatus } from './api-client.js';
import { alertFor, el, heading, panel, row } from './ui.js';
import { mount as mountCandidate } from './features/candidate.js';
import { mount as mountCompany } from './features/company.js';
import { mount as mountMatches } from './features/matches.js';

import { mount as mountDashboard } from './features/dashboard.js';
import { mount as mountSubscription } from './features/subscribe.js';
import { mountBillingManagement } from './features/billing.js';
import { mount as mountPilot } from './features/pilot.js';

const workspace = document.querySelector('#workspace');
const connection = document.querySelector('#connection');
const mode = document.querySelector('#mode');
const account = document.querySelector('#account');
const nav = document.querySelector('nav');
const subscriptionLink = ['/subscribe', '구직자 구독 신청'];
const routes = {
  '/candidate': mountCandidate,
  '/company': mountCompany,
  '/matches': mountMatches,
};
let activeApi;

async function load() {
  const slot = el('div', { class: 'stack' });
  workspace.replaceChildren(slot);
  workspace.setAttribute('aria-busy', 'true');
  connection.textContent = '연결 확인 중';
  mode.disabled = true;
  account.disabled = true;
  const selected = account.value || sessionStorage.getItem('orbis-account') || 'ops';
  try {
    if (activeApi) await activeApi.signOut().catch(() => {});
    const accounts = await listAccounts(mode.value);
    account.replaceChildren(...accounts.map(item => el('option', { value: item.id }, item.label)));
    account.value = accounts.some(item => item.id === selected) ? selected : 'ops';
    activeApi = await signIn(mode.value, account.value);
    sessionStorage.setItem('orbis-mode', mode.value);
    sessionStorage.setItem('orbis-account', account.value);
    connection.textContent = (mode.value === 'mock' ? '모의 API' : '저장형 데모 API') + ' 연결';
    await routes[location.pathname](slot, { api: activeApi });
  } catch (error) {
    connection.textContent = '연결 확인 필요';
    slot.replaceChildren(alertFor(error));
  } finally {
    mode.disabled = false;
    account.disabled = false;
    workspace.setAttribute('aria-busy', 'false');
  }
}

const view = location.pathname === '/' ? 'dashboard' : location.pathname === '/subscribe' ? 'subscribe' : 'development';
document.body.dataset.view = view;
document.title = (view === 'dashboard' ? '자동화 대시보드' : view === 'subscribe' ? '구직자 구독 신청' : '채용 매칭') + ' | ORBIS';
const current = nav.querySelector('a[href="' + location.pathname + '"]');
current?.setAttribute('aria-current', 'page');

function showLinks(links) {
  nav.replaceChildren(...links.map(([href, text]) =>
    el('a', { href, 'aria-current': href === location.pathname ? 'page' : null }, text)));
}

function guestLinks(subscriptionsEnabled) {
  showLinks([...(subscriptionsEnabled ? [subscriptionLink] : []), ['/', '파일럿 접속']]);
}

function signInForm(root, subscriptionsEnabled) {
  const code = el('input', { type: 'password', name: 'code', required: true, autocomplete: 'off' });
  const button = el('button', { type: 'submit', class: 'primary' }, '접속');
  const feedback = el('div');
  const form = el('form', { class: 'stack', onsubmit: async event => {
    event.preventDefault();
    button.disabled = true;
    try {
      await pilotSignIn(code.value.trim());
      code.value = '';
      await loadPilot();
    } catch (error) {
      feedback.replaceChildren(alertFor(error));
    } finally {
      button.disabled = false;
    }
  } }, el('label', { class: 'form-field' }, '접속 코드', code), button, feedback);
  root.replaceChildren(heading('ORBIS 파일럿', '운영자로부터 받은 개인 접속 코드를 입력해주세요.'),
    panel(form, subscriptionsEnabled ? el('a', { href: '/subscribe' }, '초대 코드 없이 구직자 구독 신청') : null));
}

async function loadPilot() {
  const slot = el('div', { class: 'stack' });
  workspace.replaceChildren(slot);
  try {
    const api = await pilotSession();
    const role = api.actor.role;
    const links = role === 'operator' ? [['/', '자동화 대시보드'], ['/matches', '매칭·운영'], ['/pilot', '참가자 관리']]
      : role === 'company' ? [['/company', '채용 공고'], ['/matches', '받은 제안'], ['/pilot', '알림 설정']]
        : [['/candidate', '구직 프로필'], ['/matches', '받은 제안'], ['/pilot', '알림 설정']];
    showLinks(role !== 'company' && api.subscriptionsEnabled ? [...links, subscriptionLink] : links);
    const footer = document.querySelector('.environment');
    const logout = el('button', { type: 'button', onclick: async () => {
      try {
        await api.signOut();
        location.assign('/');
      } catch (error) {
        slot.prepend(alertFor(error));
      }
    } }, '로그아웃');
    footer.replaceChildren(row(el('span', {}, api.actor.label), logout));
    footer.hidden = false;
    connection.textContent = '초대형 파일럿';
    if (location.pathname === '/pilot') await mountPilot(slot, { api });
    else if (role === 'operator' && location.pathname === '/') await mountDashboard(slot, { api });
    else if (location.pathname === '/matches' || (role === 'candidate' && location.pathname === '/candidate')
      || (role === 'company' && location.pathname === '/company')) {
      await routes[location.pathname](slot, { api });
    } else {
      location.replace(links[0][0]);
    }
  } catch (error) {
    if (error.status === 401) {
      guestLinks(status.subscriptions_enabled);
      document.querySelector('.environment').hidden = true;
      connection.textContent = '초대 접속';
      signInForm(slot, status.subscriptions_enabled);
    } else {
      slot.replaceChildren(alertFor(error));
    }
  } finally {
    workspace.setAttribute('aria-busy', 'false');
  }
}

const status = await siteStatus().catch(error => {
  workspace.replaceChildren(alertFor(error));
  workspace.setAttribute('aria-busy', 'false');
  connection.textContent = '연결 확인 필요';
  return null;
});
if (status && location.pathname === '/subscribe') {
  const pilot = status.mode === 'pilot';
  const params = new URLSearchParams(location.search);
  if (pilot) guestLinks(status.subscriptions_enabled);
  if (pilot && (params.has('manage') || params.has('payment'))) {
    mountBillingManagement(workspace, params);
    connection.textContent = '구독 관리';
  } else if (status.subscriptions_enabled) {
    mountSubscription(workspace, { pilot });
    connection.textContent = pilot ? '구직자 구독 상담' : '테스트 신청';
  } else {
    workspace.replaceChildren(heading('구직자 구독 신청', '현재 구독 상담 접수가 닫혀 있습니다.'));
    connection.textContent = '접수 대기';
  }
  workspace.setAttribute('aria-busy', 'false');
} else if (status?.mode === 'pilot') {
  await loadPilot();
} else if (status && Object.hasOwn(routes, location.pathname)) {
  document.querySelector('.environment').hidden = false;
  mode.value = sessionStorage.getItem('orbis-mode') === 'mock' ? 'mock' : 'api';
  mode.addEventListener('change', load);
  account.addEventListener('change', load);
  await load();
} else if (status) {
  const slot = el('div', { class: 'stack' });
  workspace.append(slot);
  try {
    const api = await signIn('api', 'ops');
    await mountDashboard(slot, { api });
    connection.textContent = '합성 데이터 · 모의 발송';
  } catch (error) {
    connection.textContent = '연결 확인 필요';
    slot.replaceChildren(alertFor(error));
  } finally {
    workspace.setAttribute('aria-busy', 'false');
  }
}
