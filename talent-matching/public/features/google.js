import { discovery } from '../api-client.js';
import { icon } from './icons.js';
import { el, heading, alertFor } from '../ui.js';

async function request(operation, args) {
  const response = await fetch('/api/google.' + operation, {
    cache:'no-store',
    ...(args && { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(args) }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error?.message ?? 'Google 로그인에 실패했습니다.');
  return result.data;
}

export async function prefill(root) {
  const profile = await request('me');
  if (!profile) return;
  for (const key of ['name', 'email']) {
    const input = root.querySelector('input[name="' + key + '"]');
    if (input && !input.value && document.activeElement !== input && profile[key]?.length <= input.maxLength) {
      input.value = profile[key];
    }
  }
}

export function loadGoogle() {
  if (window.google?.accounts?.id) return Promise.resolve(window.google.accounts.id);
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error('Google 로그인 버튼을 불러오지 못했습니다. 브라우저 설정을 확인해 주세요.'));
    const timer = setTimeout(fail, 12000);
    const script = el('script', {
      src:'https://accounts.google.com/gsi/client?hl=ko', async:true,
      onload:() => {
        clearTimeout(timer);
        if (window.google?.accounts?.id) resolve(window.google.accounts.id);
        else fail();
      },
      onerror:() => { clearTimeout(timer); fail(); },
    });
    document.head.append(script);
  });
}

// A return URL is never taken verbatim from a query string.
export function afterSignIn(next) {
  return ['/jobs','/subscribe','/recommend'].includes(next) ? next : '/recommend';
}

export async function mount(root, signedIn) {
  const destination=afterSignIn(new URLSearchParams(location.search).get('next'));
  const content = el('div', {class:'member-area stack'});
  const feedback = el('div', {class:'feedback', 'aria-live':'polite'});
  const links = el('div', {class:'form-links'},
    el('a',{href:'/jobs'},'채용 공고 보기'),el('a',{href:'/pilot'},'참가자 코드로 접속'));
  const fail = error => {
    content.replaceChildren(alertFor(error), el('a',{href:'/login?next='+encodeURIComponent(destination)},'다시 시도'));
  };
  root.replaceChildren(el('div',{class:'account-art','aria-hidden':'true'}),
    heading(signedIn ? '내 계정' : 'ORBIS 로그인', signedIn
    ? 'Google 계정으로 로그인했습니다.'
    : 'Google 계정으로 로그인하면 다른 기기에서도 이번 달 추천 기록과 남은 횟수를 확인할 수 있습니다.'),
    content, feedback, links);
  try {
    if (signedIn) {
      const member = await request('me');
      if (!member) return location.replace('/login');
      const logout = el('button',{type:'button',onclick:async()=>{
        logout.disabled = true;
        try {
          await request('logout',{});
          location.replace('/jobs');
        } catch (error) {
          feedback.replaceChildren(alertFor(error));
          logout.disabled = false;
        }
      }},'로그아웃');
      const credits=el('p',{class:'account-quota','aria-live':'polite'});
      content.append(el('div',{},el('strong',{},member.name),el('p',{},member.email)),credits,
        el('a',{class:'sun',href:'/recommend'},'내 추천 보기',icon('arrow')),logout);
      void discovery('status').then(data=>{
        if(data.paid) logout.before(el('a',{href:'/subscribe?manage=1'},'구독 관리·해지'));
        credits.textContent=data.paid?'구독 중 · 무제한 추천':'이번 달 무료 추천 '+data.remaining+' / 3회 남음';
      }).catch(()=>{credits.textContent='맞춤 추천에서 사용 횟수를 확인하세요.';});
    } else {
      const button = el('div',{class:'member-button'});
      content.append(button, el('p',{class:'meta'},'로그인은 최대 7일간 유지됩니다. 책갈피와 저장한 프로필 조건은 이 브라우저에만 남습니다.'));
      button.textContent = 'Google 로그인 준비 중…';
      const [{clientId,nonce}, google] = await Promise.all([request('start',{}), loadGoogle()]);
      google.initialize({client_id:clientId, nonce, auto_select:false, ux_mode:'popup',
        callback:async ({credential})=>{
          button.textContent = '로그인 확인 중…';
          try {
            await request('verify',{credential});
            location.replace(destination);
          } catch (error) { fail(error); }
        },
      });
      button.replaceChildren();
      google.renderButton(button,{type:'standard',theme:'outline',size:'large',text:'signin_with',locale:'ko',
        width:Math.min(400, Math.floor(button.getBoundingClientRect().width))});
    }
  } catch (error) { fail(error); }
}
