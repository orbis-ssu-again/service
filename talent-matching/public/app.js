import { listAccounts, signIn } from './api-client.js';
import { alertFor, el } from './ui.js';
import { mount as mountCandidate } from './features/candidate.js';
import { mount as mountCompany } from './features/company.js';
import { mount as mountMatches } from './features/matches.js';

import { mount as mountDashboard } from './features/dashboard.js';
import { mount as mountSubscription } from './features/subscribe.js';

const workspace = document.querySelector('#workspace');
const connection = document.querySelector('#connection');
const mode = document.querySelector('#mode');
const account = document.querySelector('#account');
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
document.title = (view === 'dashboard' ? '자동화 대시보드' : view === 'subscribe' ? '기업 구독 신청' : '채용 매칭') + ' | ORBIS';
const current = document.querySelector('nav a[href="' + location.pathname + '"]');
current?.setAttribute('aria-current', 'page');
if (Object.hasOwn(routes, location.pathname)) {
  document.querySelector('.environment').hidden = false;
  mode.value = sessionStorage.getItem('orbis-mode') === 'mock' ? 'mock' : 'api';
  mode.addEventListener('change', load);
  account.addEventListener('change', load);
  await load();
} else {
  const slot = el('div', { class: 'stack' });
  workspace.append(slot);
  try {
    if (location.pathname === '/subscribe') {
      mountSubscription(slot);
      connection.textContent = '테스트 신청';
    } else {
      const api = await signIn('api', 'ops');
      await mountDashboard(slot, { api });
      connection.textContent = '합성 데이터 · 모의 발송';
    }
  } catch (error) {
    connection.textContent = '연결 확인 필요';
    slot.replaceChildren(alertFor(error));
  } finally {
    workspace.setAttribute('aria-busy', 'false');
  }
}
