import { el, action, alertFor, notice } from '../ui.js';
import { openings } from './openings.js';
import { roles, recommend, proposal, experienceLabel } from './recommend.js';

const labels = { manual:'Gmail 발송 대기', manual_sent:'수동 발송 완료', queued:'발송 대기', sending:'발송 중',
  accepted:'발송사 접수', failed:'실패', cancelled:'취소', suppressed:'수신 거부' };
function field(label, name, attrs) {
  return el('label',{class:'form-field'},label,el('input',{name,required:true,...attrs}));
}
export async function mountOutreach(root, api, emailEnabled) {
  const feedback = el('div',{'aria-live':'polite'});
  const history = el('div',{class:'stack'});
  const preview = el('div',{class:'stack'});
  const select = el('select',{name:'opening',required:true});
  const search = el('a',{target:'_blank',rel:'noopener noreferrer'},'구직 의사를 공개한 포트폴리오 검색 ↗');
  const button = el('button',{type:'submit',class:'primary'},emailEnabled ? '제안 메일 발송 대기열에 등록' : 'Gmail 발송 준비');
  const form = el('form',{class:'stack'},
    el('label',{class:'form-field'},'희망 직무',el('select',{name:'role'},roles.map(role=>el('option',{value:role},role)))),
    search, field('연락 이메일','email',{type:'email',maxlength:160}),
    field('실무 경력 (년)','experience',{type:'number',min:0,max:30,step:1,required:false,placeholder:'미확인은 공란, 신입은 0'}),
    field('확인한 기술','skills',{maxlength:150,placeholder:'예: Python, PyTorch'}),
    el('label',{class:'form-field'},'조건에 맞는 공고',select),
    field('메일에 넣을 추천 이유','reason',{minlength:10,maxlength:300,placeholder:'프로젝트에서 사용하신 기술과 공고의 업무가 겹쳐 연락드립니다.'}),
    preview,el('label',{class:'checkbox-field'},el('input',{type:'checkbox',name:'confirmed',required:true}),
      '구직자의 제안 수신 의사와 이 이메일의 연락 용도, 공고의 지원 조건을 확인했습니다.'),button);
  const file = el('input',{type:'file',accept:'.json,application/json'});
  const profiles = el('div',{class:'stack'});
  file.onchange = async () => {
    profiles.replaceChildren();
    const chosen = file.files[0];
    if (!chosen) return;
    try {
      if (chosen.size > 1000000) throw Error();
      const records = JSON.parse(await chosen.text());
      if (!Array.isArray(records) || records.length > 50) throw Error();
      for (const record of records) {
        const url = new URL(record.url);
        if (url.protocol !== 'https:' || !roles.includes(record.role) || !Array.isArray(record.skills)) throw Error();
        const skills = record.skills.filter(item=>typeof item==='string').join(', ').slice(0,150);
        profiles.append(el('div',{class:'row'},
          el('a',{href:url.href,rel:'noopener noreferrer',target:'_blank'},url.hostname + ' · ' + record.role),
          action('기술과 직무 불러오기',()=>{
            form.reset();
            form.elements.role.value = record.role;
            form.elements.skills.value = skills;
            form.elements.experience.value = Number.isInteger(record.experience) ? record.experience : '';
            match();
            form.elements.email.focus();
          })));
      }
      if (!records.length) profiles.append(notice('조건에 맞는 후보가 없습니다.'));
    } catch {profiles.replaceChildren(notice('포트폴리오 검토 결과 JSON을 확인해주세요.',true));}
  };
  const importProfiles = el('label',{class:'form-field'},'Aside 포트폴리오 검토 결과 가져오기',file);
  const panel = el('details',{class:'panel'},el('summary',{},'구직자 발굴 및 제안 메일'),el('div',{class:'stack'},importProfiles,profiles,form,feedback,history));
  root.append(panel);
  function showPreview() {
    const job = openings.find(item=>item.id===select.value);
    preview.replaceChildren();
    if (!job) return;
    const message = proposal(job, form.elements.reason.value.trim());
    preview.append(el('a',{target:'_blank',href:job.url,rel:'noopener noreferrer'},'공고 원문 검토 ↗'),
      el('p',{},message.subject),el('pre',{class:'proposal-text'},message.text));
  }
  function match() {
    const data = Object.fromEntries(new FormData(form));
    search.href = 'https://www.google.com/search?q='+encodeURIComponent('"구직 중" "연락" 포트폴리오 서울 '+data.role+' '+data.skills);
    const choices = recommend(openings,data).filter(row=>row.matches.length
      && (data.experience !== '' || row.job.years[0] === 0 && row.job.years[1] === null));
    select.replaceChildren(el('option',{value:''},choices.length ? '검토할 공고 선택' : '직무와 일치하는 기술을 입력하세요'),
      ...choices.map(({job,matches})=>el('option',{value:job.id},job.company+' · '+job.title+' · '+experienceLabel(job.years)+' · '+matches.join(', '))));
    showPreview();
  }
  for (const name of ['role','skills','experience']) form.elements[name].oninput = match;
  select.onchange = showPreview;
  form.elements.reason.oninput = showPreview;
  async function update(id,type) {
    try {
      await api.write('outreach.update',{id,action:type});
      await refresh();
    } catch (error) {feedback.replaceChildren(alertFor(error));}
  }
  async function refresh() {
    const records = await api.read('outreach.list');
    history.replaceChildren(el('h3',{},'제안 이력 '+records.length+'건'));
    for (const item of records) {
      const actions = el('div',{class:'row'});
      if (item.status==='manual') {
        const params = new URLSearchParams({view:'cm',fs:'1',to:item.email,su:item.message.subject,body:item.message.text});
        actions.append(el('a',{href:'https://mail.google.com/mail/?'+params,rel:'noopener noreferrer',target:'_blank'},'Gmail에서 작성 ↗'),
          action('발송 완료 기록',()=>update(item.id,'sent')));
      }
      if (item.status!=='suppressed') actions.append(action('수신 거부 처리',()=>{
        if (confirm('이 주소로 보낼 제안을 중단할까요?')) return update(item.id,'suppress');
      }));
      history.append(el('div',{class:'stack'},el('strong',{},item.title),el('p',{},[item.email,labels[item.status]].filter(Boolean).join(' · ')),actions));
    }
  }
  form.onsubmit = async event => {
    event.preventDefault();
    if (button.disabled) return;
    button.disabled=true;
    try {
      const result = await api.write('outreach.create',{...Object.fromEntries(new FormData(form)),confirmed:form.elements.confirmed.checked});
      feedback.replaceChildren(notice(result.status==='queued' ? '발송 대기열에 등록했습니다.' : '아래 제안 이력에서 Gmail 작성 창을 열어 발송하세요.'));
      form.reset();
      match();
      await refresh();
    } catch (error) {feedback.replaceChildren(alertFor(error));}
    finally {button.disabled=false;}
  };
  panel.ontoggle=()=>{if(panel.open) refresh().catch(error=>feedback.replaceChildren(alertFor(error)));};
  match();
}
