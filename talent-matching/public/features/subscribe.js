import { billingPlan, submitSubscription, discovery } from '../api-client.js';
import { alertFor, el, notice } from '../ui.js';
import { roles } from './recommend.js';
import { showCheckout } from './billing.js';
import { monthlyLabel, monthlyKRW } from './pricing.js';
import { icon } from './icons.js';

const field = (label, name, attrs) => el('label', {class:'form-field'}, label,
  el('input', {id:name,name,required:true,...attrs}));

export async function mount(root, { pilot=false }={}) {
  const params=new URLSearchParams(location.search);
  const plan=pilot ? await billingPlan() : null;
  if(plan && plan.amount!==monthlyKRW) throw new Error('결제 요금 설정을 확인 중입니다.');
  const signed=document.body.dataset.member==='true';
  const base='/subscribe';
  const manage=el('a',{href:base+'?manage=1'},'구독 관리·해지');
  const perks=['스타트업 채용 공고 전체 열람','회사 추천 횟수 제한 없음','매번 최대 세 곳과 추천 이유 공개'];
  const pricing=el('section',{class:'pricing'},
    el('div',{class:'price-art'},el('span',{class:'overline'},'ORBIS MEMBERSHIP'),
      el('h1',{},monthlyLabel),
      el('p',{},plan?.mode==='live'?'매월 자동결제':plan?'테스트 결제 전용':'출시 예정 요금')),
    el('ul',{},perks.map(p=>el('li',{},icon('check',17),p))),
    el('p',{class:'plan-note'},'무료로도 공고 5건을 둘러보고 매월 3회 추천을 받을 수 있습니다. 매번 첫 번째 회사가 공개됩니다.'));
  const section=el('section',{class:'subscription-form stack'},pricing);
  root.replaceChildren(section);
  if(plan) {
    const access=await discovery('status');
    if(access.paid) {
      section.append(notice('구독 이용 중입니다.'),el('div',{class:'form-links'},el('a',{href:'/recommend'},'내 추천 보기'),manage));
      return;
    }
    if(document.body.dataset.google==='true'&&!signed) {
      section.append(el('a',{class:'sun plan-login',href:'/login?next=%2Fsubscribe'},'로그인하고 구독하기',icon('arrow')),
        el('div',{class:'form-links'},manage));
      return;
    }
  }
  const buttonText=plan?'결제 조건 확인하기':'구독 출시 알림 신청';
  const button=el('button',{type:'submit',class:'primary apply-button'},buttonText);
  const form=el('form',{class:'stack','aria-describedby':'application-note'},
    plan && field('이름','name',{maxlength:80,autocomplete:'name',placeholder:'이름'}),
    field('이메일','email',{type:'email',maxlength:160,autocomplete:'email',placeholder:'name@example.com'}),
    plan && field('희망 직무','desired_role',{maxlength:160,placeholder:'예) 주니어 백엔드 개발자'}),
    el('label',{class:'checkbox-field'},el('input',{type:'checkbox',name:'agreed',required:true}),
      plan?'이름, 이메일, 희망 직무를 구독 신청과 관리에 사용하는 데 동의합니다.':
          'ORBIS가 구독 출시 알림을 한 번 보내는 데 이메일 주소를 사용하는 것에 동의합니다.'),
    button,el('p',{class:'meta',id:'application-note'},!pilot?'로컬 데모입니다. 테스트 정보만 입력해 주세요.':
      plan?'다음 단계에서 동의 후 카드를 인증하면 첫 결제가 진행됩니다.':'지금은 결제되지 않습니다. 출시 후 직접 구독하실 수 있습니다.'));
  if (plan && roles.includes(params.get('role'))) form.elements.desired_role.value=params.get('role');
  const result=el('div',{class:'feedback'});
  const formArea=el('div',{class:'stack'},form,result);
  const back=el('a',{href:'/jobs'},'채용 공고 보기');
  section.append(formArea,el('div',{class:'form-links'},back,plan?manage:null,
    el('a',{href:'mailto:orbisneworbit@gmail.com'},'이메일 문의')));
  let pending;
  form.onsubmit=async event=>{
    event.preventDefault();
    if(button.disabled)return;
    button.disabled=true; button.textContent='신청 접수 중…';
    result.replaceChildren();
    const request={...Object.fromEntries(new FormData(form)),agreed:form.elements.agreed.checked,
      purpose:plan?'checkout':'launch'};
    const signature=JSON.stringify(request);
    if(pending?.signature!==signature)pending={signature,id:crypto.randomUUID()};
    try {
      const application=await submitSubscription(request,pending.id);
      const completed=el('section',{class:'subscription-confirmation stack',role:'status',tabindex:'-1'},
        el('h2',{},plan?'결제 조건을 확인해 주세요':'출시 알림을 신청했습니다'),
        el('p',{},'접수 번호 '+application.id.slice(0,8)),
        el('p',{},plan?'아직 결제되지 않았습니다.':'출시되면 이메일로 알려드립니다. 자동으로 구독되지 않습니다.'));
      formArea.replaceChildren(completed);
      completed.focus();
      if(plan) await showCheckout(formArea,application,plan);
    } catch(error) {
      result.replaceChildren(alertFor(error));
      button.disabled=false;button.textContent=buttonText;
    }
  };
}
