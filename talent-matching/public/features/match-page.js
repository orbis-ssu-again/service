import { monthlyLabel } from './pricing.js';
import { discovery } from '../api-client.js';
import { el } from '../ui.js';
import { signals } from './signals.js';
import { experienceLabel } from './recommend.js';
import { logos } from './jobs.js';
import { gate } from './gate.js';
import { icon } from './icons.js';

async function pdfText(file) {
  if (file.size>8*1024*1024) throw new Error('8MB 이하의 PDF를 선택해 주세요.');
  const pdf = await import('/vendor/pdf.js');
  pdf.GlobalWorkerOptions.workerSrc='/vendor/pdf-worker.js';
  const task=pdf.getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false,useSystemFonts:true});
  try {
    const doc=await task.promise;
    if (doc.numPages>25) throw new Error('25페이지 이하의 PDF를 선택해 주세요.');
    const lines=[];
    for (let i=1;i<=doc.numPages;i++) {
      const page=await doc.getPage(i);
      const {items}=await page.getTextContent();
      lines.push(items.map(t=>t.str).join(' '));
      page.cleanup();
    }
    return lines.join('\n').slice(0,60000);
  } finally {await task.destroy();}
}

function tags(list) {
  return el('div',{class:'signal-list'},[...new Set(list)].map(value=>el('span',{},value)));
}

function resultCard({job,reasons},index) {
  return el('article',{class:'pick'},
    el('div',{class:'result-company'},el('img',{width:40,height:40,src:'/companies/'+logos[job.company],alt:''}),
      el('h3',{},job.company),el('span',{},'0'+(index+1))),
    el('a',{href:job.url,rel:'noopener noreferrer',target:'_blank'},job.title,icon('external',18)),
    el('p',{},job.region,' · ',experienceLabel(job.years),job.workplace?.toLowerCase()==='hybrid'?' · 하이브리드':''),
    reasons.length ? el('div',{class:'because'},'일치한 조건',tags(reasons)) : tags(job.skills.slice(0,5)));
}

export async function mount(root,subscriptions) {
  const query=el('textarea',{id:'wish',rows:3,maxlength:600,placeholder:'예) 서울에서 Python을 쓰는 백엔드 팀을 찾고 있어요.'});
  const examples=el('div',{class:'examples'},['서울에서 Python을 쓰는 팀','AI 스타트업','B2B SaaS 영업'].map(value=>
    el('button',{type:'button',onclick:()=>{query.value=value;query.focus();}},value)));
  const profile=el('textarea',{rows:4,'aria-label':'LinkedIn 프로필 내용',maxlength:60000,placeholder:'LinkedIn에서 소개, 경력, 보유 기술을 복사해 붙여넣으세요.'});
  const upload=el('input',{type:'file',id:'profile-file',accept:'.pdf,application/pdf',class:'sr-only'});
  const extracted=el('div',{'aria-live':'polite',class:'extracted'});
  const counter=el('span',{class:'credits','aria-live':'polite'},'잔여 횟수 확인 중');
  const submit=el('button',{type:'submit',class:'sun',disabled:true},'추천받기',icon('arrow',19));
  const feedback=el('div',{role:'alert',class:'match-alert'});
  const output=el('section',{class:'picks',tabindex:'-1','aria-live':'polite'});
  const clear=el('button',{type:'button',class:'clear-profile',hidden:true},'프로필 지우기');
  const remember=el('input',{type:'checkbox'});
  const storageKey='orbis.profile-signals.v1';
  const details=el('details',{class:'importer'},el('summary',{},el('span',{'aria-hidden':'true'},'in'),'LinkedIn 프로필 분석',el('small',{},'선택'),icon('plus',18)),
    el('div',{class:'import-area'},el('p',{},'프로필 원문과 PDF는 이 브라우저에서만 읽습니다. 추천을 요청할 때 추출한 직무·기술·경력만 조건과 함께 전송합니다.'),
      profile,el('div',{class:'import-tools'},upload,el('label',{for:'profile-file'},icon('plus',16),'PDF 불러오기'),clear),
      extracted,el('label',{class:'remember'},remember,'이 브라우저에 분석한 조건만 기억하기')));
  let state,reading=false,busy=false,pending,parsed={},valid=true;
  function update() {
    submit.disabled=!state||reading||busy||state.remaining===0;
    if (!state) return;
    root.dataset.access=String(state.paid);
    root.dataset.remaining=String(state.remaining);
    counter.textContent=state.paid?'구독 중 · 무제한 추천':'이번 달 무료 추천 '+state.remaining+' / 3회 남음';
    if (!state.remaining&&!state.paid) {
      submit.hidden=true;
      if (subscriptions&&!form.querySelector('a.sun')) submit.after(el('a',{class:'sun',href:'/subscribe'},monthlyLabel+' 구독 안내',icon('arrow',18)));
    }
  }
  function store() {
    try {
      if (remember.checked && valid && !clear.hidden) localStorage.setItem(storageKey, JSON.stringify(parsed));
      else localStorage.removeItem(storageKey);
    } catch {remember.checked=false;feedback.textContent='브라우저 저장소를 사용할 수 없습니다.';}
  }
  remember.onchange=store;
  function parse(text,name) {
    parsed=signals(text);
    const labels=[...parsed.roles,...parsed.skills];
    if (parsed.years) labels.push(+parsed.years?parsed.years+'년차':'신입');
    valid=Boolean(labels.length) || (!text.trim()&&!name);
    clear.hidden=!name&&!text;
    extracted.replaceChildren();
    if (name) extracted.append(el('strong',{},name));
    if (labels.length) extracted.append(tags(labels));
    if (!valid) extracted.append(el('p',{},/linkedin\.com/i.test(text)?'링크만으로 경력을 읽을 수 없습니다. 프로필 본문이나 PDF를 넣어 주세요.':'직무와 기술을 찾지 못했습니다. 프로필 내용을 확인하거나 지워주세요.'));
    feedback.replaceChildren();
    store();
  }
  try {
    const saved=JSON.parse(localStorage.getItem(storageKey));
    if (Array.isArray(saved?.roles)&&Array.isArray(saved?.skills)&&typeof saved.years==='string') {
      parsed=saved;remember.checked=true;clear.hidden=false;details.open=true;
      extracted.append(el('strong',{},'저장한 조건'),tags([...parsed.roles,...parsed.skills,...(parsed.years?[parsed.years+'년차']:[])]));
    }
  } catch { /* Optional local preferences are unavailable. */ }
  profile.oninput=()=>{upload.value='';parse(profile.value);};
  clear.onclick=()=>{upload.value='';profile.value='';parse('');profile.focus();};
  upload.onchange=async()=>{
    const file=upload.files[0];
    if (!file) return;
    profile.value='';
    reading=profile.disabled=upload.disabled=clear.disabled=true;
    extracted.textContent='PDF를 분석하고 있습니다…';
    update();
    try {parse(await pdfText(file),file.name);}
    catch (error) {
      parsed={};valid=false;clear.hidden=false;store();
      extracted.textContent=/이하의 PDF/.test(error.message)?error.message:'PDF를 읽지 못했습니다. 암호가 없는 PDF를 쓰거나 프로필 본문을 붙여넣으세요.';
    } finally {reading=profile.disabled=upload.disabled=clear.disabled=false;update();}
  };

  function display(data,previous=false) {
    const count=data.results.length+data.locked;
    output.replaceChildren();
    if (data.applied?.length) output.append(el('div',{class:'because'},'해석한 조건',tags(data.applied)));
    if (!count) {
      if (!previous) output.append(el('p',{},'조건에 맞는 공고가 없습니다. 지역이나 직무를 넓혀 보세요. 추천 횟수는 그대로입니다.'));
      return;
    }
    output.append(el('h2',{},previous?'최근 추천':'추천 스타트업 '+count+'곳'),...data.results.map(resultCard));
    if (data.locked) output.append(gate('추천 회사 '+data.locked+'곳이 더 있어요',data.locked,subscriptions));
  }

  const form=el('form',{class:'wish-form',onsubmit:async event=>{
    event.preventDefault();
    if (submit.disabled) return;
    feedback.replaceChildren();
    if (!valid) {details.open=true;profile.focus();return;}
    if (!query.value.trim()&&!Object.values(parsed).some(v=>v.length)) {
      feedback.textContent='원하는 조건을 적거나 LinkedIn 프로필을 추가해 주세요.';query.focus();return;
    }
    const body={query:query.value.trim(),profile:parsed};
    const signature=JSON.stringify(body);
    if(pending?.signature!==signature) pending={signature,requestId:crypto.randomUUID()};
    busy=true;update();submit.textContent='찾는 중…';
    try {
      state=await discovery('match',{...body,requestId:pending.requestId});
      pending=null;
      display(state);
      output.focus({preventScroll:true});
      output.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
    } catch(error) {
      feedback.textContent=error.message;
      if (error.code==='MONTHLY_LIMIT') state.remaining=0;
    } finally {
      busy=false;submit.replaceChildren('추천받기',icon('arrow',19));update();
    }
  }},el('label',{for:'wish'},'원하는 회사나 직무'),query,examples,details,feedback,el('div',{class:'send-wish'},counter,submit));
  const note=el('p',{class:'quota-note'});
  root.replaceChildren(el('header',{class:'match-head'},el('span',{class:'overline'},'PERSONAL MATCH'),
    el('h1',{},'어떤 팀에서 일하고 싶으세요?'),
    el('p',{},'직무, 지역, 경력, 기술을 자유롭게 적어주세요. 공고에서 조건을 확인하고 최대 세 곳을 추천합니다.')),
    form,note,output);
  state=await discovery('status');
  if(!state.paid) note.textContent='무료로 첫 번째 회사를 확인할 수 있습니다. '+(document.body.dataset.member==='true'?'계정':'이 브라우저')+' 기준 매월 1일에 3회가 충전됩니다.';
  update();display(state,true);
}
