import { createHash, timingSafeEqual } from 'node:crypto';
import { requireThat, validate } from '../core/errors.js';
import { openings } from '../catalog/openings.js';
import { categories, recommend, isOpen } from '../../public/features/recommend.js';
import { signals, skills } from '../../public/features/signals.js';
import { browseOrder } from '../../public/features/browse-order.js';

const hash = value => createHash('sha256').update(value).digest('hex');
const preview = 5;
const freeLimit = 3;
function entitled(state, code, mode, time, identity) {
  if (!['test','live'].includes(mode)) return false;
  if (identity?.startsWith('google:')) {
    const owner = hash(identity);
    if (Object.values(state.pilot?.billing ?? {}).some(r => r.owner === owner && r.mode === mode
      && r.payments?.length && r.paidUntil > time)) return true;
  }
  if (typeof code !== 'string') return false;
  const auth = code.match(/^([0-9a-f-]{36})\.([a-f0-9]{64})$/);
  const record = auth && state.pilot?.billing?.[auth[1]];
  return Boolean(record && !record.owner && record.mode === mode && record.paidUntil > time && record.payments?.length
    && /^[0-9a-f]{64}$/.test(record.manageHash) && timingSafeEqual(Buffer.from(record.manageHash), Buffer.from(hash(auth[2]))));
}

const areas = ['서울','경기','화성','대전','대구','전주','광주','천안','부산','인천','세종','제주','울산','수원','성남','판교','강남','광교','충북','충남','경남','경북','전남','전북','강원'];
const domains = [
  [/핀테크|결제|포스기/i,'핀테크',['페이히어']],
  [/반도체|AI칩|NPU/i,'반도체',['퓨리오사AI','리벨리온']],
  [/인공지능|\bAI\b|머신러닝|생성형|딥러닝/i,'AI',['업스테이지','라이너','트웰브랩스','슈퍼브에이아이','리벨리온','퓨리오사AI']],
  [/보안|인증|신원/i,'보안',['호패']],
];
const unique = values => [...new Set(values)];
function roleMatch(name,job) {
  if (['디자인','프론트엔드','백엔드'].includes(name) && /physical design|compiler|chip design|design verification|design validation|design engineer|soc design/i.test(job.title)) return false;
  return job.focus?.includes(name) || categories.find(([label])=>label===name)?.[1].test(job.title.replace(/^Timely AI\s*-\s*/i,''));
}
export function rank(jobs, query, profile, time) {
  const excluded = [];
  const text = query.replace(/Seoul/gi,'서울').replace(/인공지능/g,'AI').replace(/(인턴|계약직|정규직|서울|경기|백엔드|프론트엔드|마케팅|영업|디자인|하이브리드|원격)(?:은|는|을|를)?\s*(?:제외|빼고|말고|싫어)/g,(_,v)=>{excluded.push(v);return ' ';});
  const hints = signals(text);
  if (hints.years==='' && /\d+\s*년/.test(text)) hints.years=text.match(/(\d{1,2})\s*년/)[1];
  const prefs = hints.roles.filter(r=>!['AI·머신러닝','하드웨어','인프라·보안'].includes(r));
  const industry = domains.filter(([re])=>re.test(text));
  const roles = prefs.length ? prefs : industry.length ? [] : hints.roles;
  const places = areas.filter(area=>text.includes(area));
  const junior = /주니어|junior/i.test(text);
  const workplace = /하이브리드|hybrid/i.test(text)?'Hybrid':/원격|재택|리모트|remote/i.test(text)?'Remote':'';
  const type = /인턴|intern/i.test(text)?'인턴':/정규직|full[ -]?time/i.test(text)?'정규직':/계약직/.test(text)?'계약직':'';
  const experience = hints.years || profile.years;
  const wanted = unique([...hints.skills,...profile.skills]);
  const desired = roles.length ? roles : profile.roles;
  const company = unique(jobs.map(job=>job.company)).filter(c=>text.toLowerCase().includes(c.toLowerCase()));
  const labels = unique([...places,junior?'주니어':'',...roles,...company,...industry.map(d=>d[1]),type,workplace==='Hybrid'?'하이브리드':workplace?'원격':'',
    experience ? (+experience?experience+'년차':'신입') : '',...hints.skills,...excluded.map(s=>s+' 제외')].filter(Boolean));
  validate(labels.length || profile.roles.length || profile.skills.length,'직무, 지역, 경력, 기술 중 한 가지 이상을 알려주세요. 예를 들어 “서울에서 Python을 쓰는 팀”으로 검색해 보세요.');
  const items = recommend(jobs,{skills:wanted.join(','),experience},time).flatMap(({job,matches,score})=>{
    if (/전문연구요원|병역특례/.test(job.title) && !/가능/.test(job.title) && !/전문연구요원|병역특례/.test(query)) return [];
    if (junior && (job.years[0]>2 || /senior|lead|director|시니어|팀장/i.test(job.title))) return [];
    if (experience==='0' && /시니어|경력\//.test(job.type??'') && !/주니어/.test(job.type)) return [];
    const role = desired.find(r=>roleMatch(r,job));
    const domain = industry.find(d=>d[2].includes(job.company));
    const where = places.find(p=>job.region.includes(p));
    const kind = job.type === 'FullTime' ? '정규직' : job.type || '';
    const hybrid = job.workplace?.toLowerCase()==='hybrid';
    if ((places.length && !where) || (roles.length && !role) || (industry.length && !domain && !industry.some(d=>d[1]==='AI' && roleMatch('AI·머신러닝',job)))
      || (company.length && !company.includes(job.company)) || (type && !kind.includes(type) && !(type==='인턴' && /intern|인턴/i.test(job.title)))
      || (workplace && workplace.toLowerCase()!==job.workplace?.toLowerCase())
      || excluded.some(e=>job.region.includes(e)||kind.includes(e)||roleMatch(e,job)||job.title.includes(e)||(e==='인턴'&&/intern/i.test(job.title))||(e==='하이브리드'&&hybrid))) return [];
    const skillHits=matches.filter(s=>hints.skills.includes(s));
    const explicitTech = hints.skills.filter(s=>/^[A-Za-z]/.test(s) && !['NPU','B2B','SaaS'].includes(s));
    if (explicitTech.length && !explicitTech.some(s=>matches.includes(s)) && !/선호|우대|좋겠/.test(text)) return [];
    if (hints.skills.length && !skillHits.length && !domain && !roles.length && !company.length && !hints.roles.some(r=>roleMatch(r,job))) return [];
    if ((profile.skills.length || profile.roles.length) && !role && !matches.length && !roles.length && !domain && !company.length) return [];
    return [{job,matches,score:score+(role?25:0)+skillHits.length*18+(domain?20:0)+(junior && /junior|주니어/i.test(job.title+' '+kind)?20:0),
      reasons:unique([role,domain?.[1],where,type,workplace && (hybrid?'하이브리드':'원격'),...matches,experience && job.years[0]!==null?'경력 범위 일치':''].filter(Boolean))}];
  }).sort((a,b)=>b.score-a.score);
  const seen = new Set();
  return {labels,rows:items.filter(({job})=>!seen.has(job.company)&&seen.add(job.company)).slice(0,3)};
}

export function feed(time,paid=false,jobs=openings) {
  const active = jobs.filter(job=>isOpen(job,time));
  const list = paid ? active : browseOrder(recommend(active,{},time)).slice(0,preview).map(row=>row.job);
  return {paid,total:active.length,companies:new Set(active.map(j=>j.company)).size,jobs:list};
}

export function discover(state, commit, action, args, identity, mode, time, jobs=openings) {
  const paid = entitled(state,args.code,mode,time,identity);
  if (action==='feed') return feed(time,paid,jobs);
  const active = jobs.filter(job=>isOpen(job,time));
  const month = new Date(time + 9*3600000).toISOString().slice(0,7);
  const users = state.discovery?.month===month ? state.discovery.users : {};
  const key = hash(identity);
  const user = users[key] ?? {requests:[]};
  const info = () => ({paid,remaining:paid?null:Math.max(0,freeLimit-user.requests.length),month});
  const project = rows => ({...info(),results:rows.slice(0,paid?3:1),locked:paid?0:Math.max(0,rows.length-1)});
  const restore = ids => ids.map(id=>active.find(job=>job.id===id)).filter(Boolean).map(job=>({job,matches:[],reasons:[]}));
  if (action==='status') return project(restore(user.latest??[]));
  const {query='',profile={},requestId} = args;
  validate(typeof query==='string' && query.length<=600 && typeof requestId==='string' && /^[0-9a-f-]{36}$/.test(requestId),'입력한 조건을 확인해 주세요.');
  validate(profile && typeof profile==='object' && !Array.isArray(profile),'프로필을 확인해 주세요.');
  const labels = (values,possible) => Array.isArray(values)?possible.filter(v=>values.includes(v)):[];
  const clean = {roles:labels(profile.roles,categories.map(([label])=>label)),skills:labels(profile.skills,skills),
    years:typeof profile.years==='string' && /^\d{1,2}$/.test(profile.years)?profile.years:''};
  const previous = user.requests.find(item=>item.requestId===requestId);
  if (previous) return project(restore(previous.ids));
  requireThat(paid || info().remaining>0,'MONTHLY_LIMIT',429,'이번 달 무료 추천 3회를 모두 사용했습니다. 다음 달 1일에 다시 받을 수 있습니다.');
  const {rows,labels:applied} = rank(active,query,clean,time);
  if (rows.length) {
    const ids = rows.map(row=>row.job.id);
    const updated = {latest:ids,requests:paid?user.requests:[...user.requests,{requestId,ids}]};
    commit({...state,discovery:{month,users:{...users,[key]:updated}}});
    return {...project(rows),remaining:paid?null:freeLimit-updated.requests.length,applied};
  }
  return {...project([]),applied};
}
