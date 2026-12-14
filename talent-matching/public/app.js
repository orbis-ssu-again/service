import { listAccounts, pilotSession, pilotSignIn, signIn, siteStatus } from './api-client.js';
import { alertFor, el, heading, row } from './ui.js';
const workspace = document.querySelector('#workspace');
const connection = document.querySelector('#connection');
const mode = document.querySelector('#mode');
const account = document.querySelector('#account');
const nav = document.querySelector('nav');
const subscriptionLink = ['/subscribe', '구독 상담'];
const jobLink = ['/jobs', '채용 공고'];
const mountDashboard = (...args) => import('./features/dashboard.js').then(m => m.mount(...args));
const routes = {
  '/candidate': (...args) => import('./features/candidate.js').then(m => m.mount(...args)),
  '/company': (...args) => import('./features/company.js').then(m => m.mount(...args)),
  '/matches': (...args) => import('./features/matches.js').then(m => m.mount(...args)),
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

const path = location.pathname;
const shell = document.body.dataset;
const status = shell.mode ? { mode: shell.mode, subscriptions_enabled: shell.subscriptions === 'true' }
  : await siteStatus().catch(() => null);

function setView(view, title) {
  shell.view = view;
  document.title = title + ' | ORBIS';
  document.querySelector('.topline').hidden = view !== 'private';
}

function showLinks(links, current = path) {
  nav.replaceChildren(...links.map(([href, text]) =>
    el('a', { href, 'aria-current': href === current ? 'page' : null }, text)));
}

async function showPublic() {
  const enabled = status?.subscriptions_enabled;
  const pilot = status?.mode === 'pilot';
  const jobs = path === '/' || path === '/jobs';
  if (!nav.childElementCount) {
    showLinks([...(pilot ? [] : [['/', '대시보드']]), jobLink, ...(enabled ? [subscriptionLink] : []), ...(pilot ? [['/pilot', '참가자 접속']] : [])],
      jobs ? '/jobs' : path === '/subscribe' ? path : '/pilot');
  }
  if (jobs) {
    setView('jobs', '스타트업 채용 공고');
    const { mountJobs } = await import('./features/jobs.js');
    mountJobs(workspace, enabled);
  } else if (path === '/subscribe') {
    const params = new URLSearchParams(location.search);
    if (pilot && (params.has('manage') || params.has('payment'))) {
      setView('manage', '구독 관리');
      const { mountBillingManagement } = await import('./features/billing.js');
      mountBillingManagement(workspace, params);
    } else if (enabled) {
      setView('subscribe', '구독 상담');
      const { mount } = await import('./features/subscribe.js');
      mount(workspace, { pilot });
    } else {
      setView('signin', '구독 상담');
      workspace.replaceChildren(heading('구독 상담', '현재는 상담 신청을 받지 않습니다.'), el('a', {href:'/jobs'}, '채용 공고 보기'));
    }
  } else {
    setView('signin', '참가자 접속');
    signInForm(workspace, enabled);
  }
}

function signInForm(root, subscriptionsEnabled) {
  const code = el('input', { type: 'password', name: 'code', required: true, autocomplete: 'off' });
  const button = el('button', { type: 'submit', class: 'primary' }, '접속하기');
  const feedback = el('div',{class:'feedback'});
  const form = el('form', { class: 'stack', onsubmit: async event => {
    event.preventDefault();
    button.disabled = true;
    try {
      await pilotSignIn(code.value.trim());
      code.value = '';
      location.replace(path === '/pilot' ? '/' : path);
    } catch (error) {
      feedback.replaceChildren(alertFor(error.status === 401 ? new Error('접속 코드를 다시 확인해 주세요.') : error));
    } finally {
      button.disabled = false;
    }
  } }, el('label', { class: 'form-field' }, '접속 코드', code), button, feedback);
  root.replaceChildren(heading('참가자 접속', '초대받으신 분은 개인 접속 코드를 입력해 주세요.'),
    form, el('p', {class:'signin-links'}, '코드 없이도 ', el('a', { href: '/jobs' }, '공고 탐색'),
      subscriptionsEnabled ? ['과 ', el('a', {href:'/subscribe'}, '구독 상담')] : null, '이 가능합니다.'));
}

async function loadPilot() {
  const slot = el('div', { class: 'stack' });
  workspace.replaceChildren(slot);
  try {
    const api = await pilotSession();
    const role = api.actor.role;
    const links = role === 'operator' ? [['/', '대시보드'], ['/matches', '매칭'], ['/pilot', '참가자']]
      : role === 'company' ? [['/company', '채용 공고'], ['/matches', '받은 제안'], ['/pilot', '알림 설정']]
        : [['/candidate', '구직 프로필'], ['/matches', '받은 제안'], ['/pilot', '알림 설정']];
    if (path !== '/jobs' && path !== '/subscribe') setView('private', links.find(([href]) => href === path)?.[1] ?? '채용 매칭');
    showLinks(role === 'company' ? links : [...links, jobLink, ...(api.subscriptionsEnabled ? [subscriptionLink] : [])]);
    const footer = document.querySelector('.environment');
    const logout = el('button', { type: 'button', onclick: async () => {
      try {
        await api.signOut();
        location.assign('/');
      } catch (error) {
        workspace.prepend(alertFor(error));
      }
    } }, '로그아웃');
    footer.replaceChildren(row(el('span', {}, api.actor.label), logout));
    footer.hidden = false;
    const active = nav.querySelector('[aria-current]');
    if (active && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = Math.max(0, active.offsetLeft - nav.offsetLeft - 20);
    connection.textContent = '초대형 파일럿';
    if (path === '/jobs' || path === '/subscribe') {
      workspace.replaceChildren();
      await showPublic();
    } else if (path === '/pilot') await (await import('./features/pilot.js')).mount(slot, { api });
    else if (role === 'operator' && location.pathname === '/') await mountDashboard(slot, { api });
    else if (location.pathname === '/matches' || (role === 'candidate' && location.pathname === '/candidate')
      || (role === 'company' && location.pathname === '/company')) {
      await routes[location.pathname](slot, { api });
    } else {
      location.replace(links[0][0]);
    }
  } catch (error) {
    if (error.status === 401) {
      shell.guest = 'true';
      nav.replaceChildren();
      document.querySelector('.environment').hidden = true;
      workspace.replaceChildren();
      await showPublic();
    } else {
      workspace.replaceChildren(alertFor(error));
    }
  } finally {
    workspace.setAttribute('aria-busy', 'false');
  }
}

async function start() {
  if (shell.guest === 'true' || (status?.mode !== 'pilot' && ['/jobs', '/subscribe'].includes(path))
      || (!status && path === '/')) return showPublic();
  if (!status) throw new Error('서버에 연결할 수 없습니다.');
  if (status.mode === 'pilot') return loadPilot();
  setView('private', path === '/' ? '자동화 대시보드' : '채용 매칭');
  showLinks([['/', '대시보드'], jobLink, subscriptionLink]);
  if (Object.hasOwn(routes, path)) {
    document.querySelector('.environment').hidden = false;
    mode.value = sessionStorage.getItem('orbis-mode') === 'mock' ? 'mock' : 'api';
    mode.addEventListener('change', load);
    account.addEventListener('change', load);
    await load();
  } else {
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
}

try {
  await start();
} catch (error) {
  workspace.replaceChildren(alertFor(error), el('a', {href:path}, '다시 시도'));
} finally {
  workspace.setAttribute('aria-busy', 'false');
}
