import { animateRows } from './motion.js';
import { el } from '../ui.js';
import { discovery } from '../api-client.js';
import { gate } from './gate.js';
import { roles, recommend, experienceLabel, isOpen } from './recommend.js';
import { browseOrder } from './browse-order.js';
import { icon } from './icons.js';

export const logos = {
  '퓨리오사AI':'furiosa.png', '트웰브랩스':'twelve.png', Cheiron:'cheiron.png', '호패':'hopae.svg',
  '채널코퍼레이션':'channel.webp', '업스테이지':'upstage.png', '리벨리온':'rebellions.png',
  '라이너':'liner.ico', '슈퍼브에이아이':'superb.png', '페이히어':'payhere.png',
};
const storageKey = 'orbis.saved-openings.v1';
const pageSize = 12;

function select(label, name, options) {
  return el('label', {class:'filter-field'}, label,
    el('span', {class:'dropdown'}, el('select', {name}, options.map(([value, text]) => el('option',{value},text))), icon('down',16)));
}

function listing({job, matches}, saved, toggle) {
  const logo = logos[job.company];
  const mark = el('span', {class:'company-icon','aria-hidden':'true'}, job.company[0]);
  if (logo) {
    mark.replaceChildren(el('img',{width:46,height:46,src:'/companies/'+logo,alt:'',onerror:()=>{mark.textContent=job.company[0];}}));
  }
  const save = el('button', {type:'button', class:'bookmark','aria-label':job.title+' 저장',
    'aria-pressed':String(saved), title:saved?'저장 취소':'공고 저장', onclick:()=>toggle(job,save)}, icon('bookmark',21));
  const skills = [...matches,...job.skills.filter(s=>!matches.includes(s))];
  return el('article',{class:'job-row'}, mark,
    el('div',{class:'job-info'},
      el('h3',{},el('a',{href:job.url,target:'_blank',rel:'noopener noreferrer'},
        job.title, icon('external',16), el('span',{class:'sr-only'},' 기업 공고 새 창에서 보기'))),
      el('p',{},el('strong',{},job.company),el('span',{},job.region),el('span',{},experienceLabel(job.years))),
      skills.length ? el('div',{class:'job-tags'},skills.slice(0,Math.max(4,matches.length)).map(skill=>
        el('span',{class:matches.includes(skill)?'matched':null},matches.includes(skill)?icon('check',13):null,skill))) : null),
    save);
}

export async function mountJobs(root, subscriptions) {
  const {jobs:openings, paid,total,companies} = await discovery('feed');
  root.dataset.access=String(paid);
  const current = openings.filter(job=>isOpen(job));
  const regions = [...new Set(current.flatMap(j=>j.region.split(' · ')))].filter(r=>r!=='국내');
  const frequencies = new Map();
  for (const skill of current.flatMap(j=>j.skills)) frequencies.set(skill,(frequencies.get(skill)??0)+1);
  const skills = [...frequencies.keys()].sort((a,b)=>frequencies.get(b)-frequencies.get(a));
  const saved = new Set();
  function readSaved() {
    try {
      const ids = JSON.parse(localStorage.getItem(storageKey) || '[]');
      saved.clear();
      if (Array.isArray(ids)) for (const id of ids) if (typeof id==='string') saved.add(id);
    } catch { /* Saving is still available until this page closes. */ }
  }
  const savedCount = () => current.filter(j=>saved.has(j.id)).length;
  readSaved();
  window.addEventListener('storage', event=>{
    if (event.key === storageKey || event.key === null) {readSaved();render();}
  });

  const query = el('input',{type:'search',placeholder:'기업명, 직무, 기술로 검색','aria-label':'공고 검색',maxlength:100});
  const reset = el('button',{type:'button',class:'reset'},icon('reset',15),'초기화');
  const skillInput = el('input',{type:'text',name:'skills',maxlength:120,placeholder:'예) Python, SQL',list:'skill-names'});
  const chips = el('div',{class:'suggestions'});
  const close = el('button',{type:'submit',class:'primary filter-done'});
  const form = el('form',{class:'finder',id:'finder'},
    el('div',{class:'filter-heading'},el('h2',{},icon('filters',19),'검색 조건'),reset),
    select('직무','role',[['','모든 직무'],...roles.map(r=>[r,r])]),
    select('경력','experience',[['','경력 전체'],...Array.from({length:31},(_,i)=>[String(i),i?i+'년':'신입'])]),
    select('근무지','region',[['','전국'],...regions.map(r=>[r,r])]),
    el('label',{class:'filter-field'},'보유 기술',skillInput),
    el('datalist',{id:'skill-names'},skills.map(value=>el('option',{value}))),
    chips,el('p',{class:'filter-help'},'입력한 기술과 일치하는 공고를 먼저 보여드립니다.'),close);
  const filters = el('button',{type:'button',class:'filter-toggle','aria-expanded':'false','aria-controls':'finder'});
  const consult = el('a',{class:'consult',href:'/recommend'},
    el('strong',{},'어떤 팀을 찾으세요?'),el('span',{},'맞춤 추천받기',icon('arrow',16)));
  const all = el('button',{type:'button'});
  const stored = el('button',{type:'button'});
  const order = el('select',{'aria-label':'정렬 기준'},el('option',{value:'match'},'추천순'),
    el('option',{value:'company'},'기업명순'),el('option',{value:'title'},'공고명순'));
  const summary = el('p',{class:'sr-only','aria-live':'polite'});
  const hint = el('p',{class:'result-hint',hidden:true});
  const cards = el('div',{class:'job-list'});
  const more = el('button',{type:'button',class:'show-more'});
  const results = el('section',{class:'results','aria-label':'채용 공고 목록'},
    el('div',{class:'job-toolbar'},all,stored,el('div',{class:'dropdown'},order,icon('down',15))),summary,hint,cards,more);
  const date = current.length ? new Date(Math.min(...current.map(j=>Date.parse(j.checked)))).toLocaleDateString('ko-KR',
    {timeZone:'Asia/Seoul', month:'long',day:'numeric'}) : '';
  root.replaceChildren(el('header',{class:'jobs-heading'},
    el('div',{},el('h1',{},'스타트업 채용 공고'),
      el('p',{},current.length ? paid?'기업 '+companies+'곳  ·  '+date+' 공고 확인':'전체 '+total+'건 중 '+current.length+'건 미리보기  ·  검색과 필터는 공개 공고에 적용됩니다.' : '공고 업데이트 중')),
    el('div',{class:'search-area'},el('label',{class:'search'},icon('search',19),query),filters)),
    el('div',{class:'job-layout'},el('div',{class:'filter-column'},form,consult),results));

  const wall = !paid && total>current.length ? gate('구독하면 공고 '+total+'건을 모두 볼 수 있어요',total-current.length,subscriptions) : null;
  if (wall) results.append(wall);
  const params = new URLSearchParams(location.search);
  const fields = form.elements;
  for (const name of ['role','region','experience']) {
    const value = params.get(name);
    if ([...fields[name].options].some(opt=>opt.value===value)) fields[name].value=value;
  }
  const state = history.state?.jobs ?? {};
  let onlySaved = Boolean(state.onlySaved);
  let limit = state.limit || pageSize;
  query.value = state.query ?? '';
  skillInput.value = state.skills ?? '';
  order.value = state.order ?? 'match';

  function toggle(job, button) {
    if (saved.has(job.id)) saved.delete(job.id);
    else saved.add(job.id);
    let persisted = true;
    try {localStorage.setItem(storageKey,JSON.stringify([...saved]));} catch {persisted=false;}
    const index = [...cards.querySelectorAll('.bookmark')].indexOf(button);
    if (onlySaved) {
      render();
      const buttons = cards.querySelectorAll('.bookmark');
      (buttons[index] ?? buttons[index-1] ?? stored).focus({preventScroll:true});
    } else {
      button.setAttribute('aria-pressed',String(saved.has(job.id)));
      button.title = saved.has(job.id)?'저장 취소':'공고 저장';
      stored.querySelector('span').textContent = savedCount();
    }
    summary.textContent = (saved.has(job.id)?'공고를 저장했습니다.':'저장을 취소했습니다.') + (persisted?'':' 지금 열린 페이지에서만 유지됩니다.');
  }

  function resetFilters() {
    form.reset();
    query.value='';
    order.value='match';
    update();
  }
  function render() {
    const data = Object.fromEntries(new FormData(form));
    const url = new URL(location.href);
    for (const key of ['role','region','experience']) {
      if (data[key]) url.searchParams.set(key,data[key]);
      else url.searchParams.delete(key);
    }
    try {
      history.replaceState({...history.state,jobs:{onlySaved,limit,query:query.value,skills:data.skills,order:order.value}},'',url);
    } catch { /* Browsers can throttle history updates during rapid typing. */ }
    const rows = recommend(current,{...data,query:query.value});
    let items = onlySaved ? rows.filter(({job})=>saved.has(job.id)) : rows;
    if (order.value==='match' && !data.skills.trim() && !data.experience) items = browseOrder(items);
    if (order.value!=='match') items.sort((a,b)=>a.job[order.value].localeCompare(b.job[order.value],'ko'));
    const count = [data.role,data.region,data.experience,data.skills.trim()].filter(Boolean).length;
    const selected = data.skills.split(',').map(s=>s.trim().toLowerCase()).filter(Boolean);
    order.options[0].textContent = selected.length || data.experience ? '추천순' : '기본순';
    for (const button of chips.children) {
      button.setAttribute('aria-pressed',String(selected.includes(button.value.toLowerCase())));
    }
    filters.replaceChildren(icon('filters'),count?'필터 '+count:'필터');
    reset.disabled = !count && !query.value && order.value==='match';
    close.textContent = '공고 '+items.length+'건 보기';
    all.replaceChildren(paid?'전체 공고 ':'미리보기 ',el('span',{},rows.length));
    stored.replaceChildren('저장한 공고 ',el('span',{},savedCount()));
    all.setAttribute('aria-pressed',String(!onlySaved));
    stored.setAttribute('aria-pressed',String(onlySaved));
    summary.textContent = '채용 공고 '+items.length+'건';
    const matched = items.filter(r=>r.matches.length).length;
    hint.hidden = !items.length || (!selected.length && !onlySaved);
    hint.textContent = [onlySaved?'이 브라우저에 저장한 공고 중 '+items.length+'건':null,
      selected.length?'보유 기술 일치 '+matched+'건':null].filter(Boolean).join(' · ');
    if (wall) wall.hidden = onlySaved;
    animateRows(cards,items.slice(0,limit).map(r=>listing(r,saved.has(r.job.id),toggle)));
    if (!items.length) {
      const empty = onlySaved && !savedCount();
      cards.append(el('div',{class:'no-results'},el('h3',{},empty?'저장한 공고가 없습니다':current.length?'조건에 맞는 공고가 없습니다':'공고를 업데이트하고 있습니다'),
        empty?el('p',{},'관심 있는 공고 오른쪽의 책갈피를 눌러 보세요.'):null,
        current.length ? el('button',{type:'button',onclick:()=>{
          if (empty) all.click(); else resetFilters();
          (onlySaved?stored:all).focus();
        }},empty?'전체 공고 보기':'검색 조건 초기화'):null));
    }
    more.hidden = items.length<=limit;
    more.replaceChildren('공고 더 보기',icon('down',16));
  }
  function update(){limit=pageSize;render();}
  function setExpanded(open) {
    filters.setAttribute('aria-expanded',String(open));
    form.classList.toggle('expanded',open);
  }
  for (const skill of skills.slice(0,5)) {
    const button = el('button',{type:'button',value:skill,onclick:()=>{
      const parts = skillInput.value.split(',').map(s=>s.trim()).filter(Boolean);
      const rest = parts.filter(s=>s.toLowerCase()!==skill.toLowerCase());
      if (rest.length===parts.length) rest.push(skill);
      if (rest.join(', ').length>skillInput.maxLength) {skillInput.focus();return;}
      skillInput.value=rest.join(', ');
      order.value='match';
      update();
    }},skill);
    chips.append(button);
  }
  filters.onclick=()=>setExpanded(!form.classList.contains('expanded'));
  form.oninput=event=>{if(event.target===skillInput || event.target===fields.experience) order.value='match';update();};
  form.onsubmit=event=>{
    event.preventDefault();
    if (form.classList.contains('expanded')) {setExpanded(false);filters.focus();}
  };
  query.oninput=update;
  order.onchange=update;
  reset.onclick=resetFilters;
  all.onclick=()=>{onlySaved=false;update();};
  stored.onclick=()=>{onlySaved=true;update();};
  more.onclick=()=>{
    const index=limit;
    limit+=pageSize;
    render();
    cards.children[index]?.querySelector('a')?.focus({preventScroll:true});
  };
  render();
}
