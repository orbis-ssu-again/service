export const categories = [
  ['AI·머신러닝', /machine learning|머신러닝|\b(?:ai|ml|llm|mlops)\b|인공지능|딥러닝|컴퓨터 비전/i],
  ['데이터 분석', /data analy|data scien|데이터 분석|데이터 사이언/i],
  ['백엔드', /back[ -]?end|백엔드|server engineer/i],
  ['프론트엔드', /front[ -]?end|프론트엔드/i],
  ['풀스택', /full[ -]?stack|풀스택/i],
  ['인프라·보안', /devops|security|cloud|infra|site reliability|보안|인프라/i],
  ['소프트웨어', /software|소프트웨어|엔지니어|개발자|engineer|developer/i],
  ['하드웨어', /hardware|chip|asic|soc\b|npu|firmware|fpga|반도체|하드웨어|silicon/i],
  ['프로덕트·기획', /product (?:manager|owner)|기획|프로덕트 매니저|\bpm\b/i],
  ['디자인', /design|디자인|디자이너|\bux\b|\bui\b/i],
  ['마케팅', /marketing|growth|\bcrm\b|marketer|마케팅|마케터|브랜딩/i],
  ['영업·사업개발', /sales|account executive|사업개발|세일즈|영업|business development/i],
  ['인사·경영지원', /recruit|talent|people|finance|generalist|\bhr\b|accounting|인사|재무|경영지원/i],
];
export const roles = categories.map(([label]) => label);
const tokens = value => value.toLowerCase().split(/[\s,·/]+/).filter(Boolean);
export function isOpen(job, now = Date.now()) {
  return Date.parse(job.checked) + 7 * 86400000 > now && (!job.deadline || Date.parse(job.deadline) > now);
}
export function recommend(jobs, { role = '', skills = '', experience = '', region = '', query = '' } = {}, time = Date.now()) {
  const pattern = categories.find(([label]) => role === label)?.[1];
  // Keep phrases from the skills picker intact alongside space-separated keywords.
  const wanted = new Set([...tokens(skills), ...skills.toLowerCase().split(/[,·/]+/).map(s => s.trim())]);
  const results = [];
  for (const job of jobs) {
    const jobTitle = job.title.replace(/^Timely AI\s*-\s*/i, '');
    if (!isOpen(job, time) || (pattern && !pattern.test(jobTitle)) || (region && !job.region.includes(region))) continue;
    if (!tokens(query).every(token => [job.title, job.company, ...job.skills].join(' ').toLowerCase().includes(token))) continue;
    const [min, max] = job.years;
    const known = experience !== '';
    if (known && ((min !== null && +experience < min) || (max !== null && +experience > max))) continue;
    if (known && +experience < 3 && /\b(?:senior|lead|principal|staff engineer|head of|director)\b|시니어|팀장/i.test(job.title)) continue;
    const matches = job.skills.filter(skill => wanted.has(skill.toLowerCase()));
    const score = matches.length * 10 + (known && min !== null ? 3 : 0)
      + (min === 0 && max === null && !known ? 5 : 0)
      + (known && +experience < 2 && /junior|intern|신입|인턴/i.test(job.title) ? 2 : 0);
    results.push({ job, matches, score });
  }
  return results.sort((a,b) => b.score - a.score || a.job.title.localeCompare(b.job.title, 'ko'));
}
export function experienceLabel([min,max]) {
  if (min === null) return '경력 원문 확인';
  if (max !== null) return min + '–' + max + '년';
  return min ? min + '년 이상' : '경력 무관';
}

const escapeHTML = value => String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function proposal(job, reason, unsubscribe) {
  const role = job.company + ' · ' + job.title;
  const details = [job.region,experienceLabel(job.years)].filter(Boolean).join('  ·  ');
  const intro = '안녕하세요. 스타트업 채용 공고를 소개하는 ORBIS 팀입니다.';
  const note = 'ORBIS가 선정한 공개 공고입니다. 지원 조건과 마감일은 기업 페이지에서 확인해 주세요.';
  const optout = '공고 안내를 그만 받으려면 수신 거부라고 답장해 주세요.';
  const text = [intro,reason,role,details,job.url,note,optout,unsubscribe && '수신 거부 '+unsubscribe].filter(Boolean).join('\n\n');
  const h = escapeHTML;
  const html = `<!doctype html><html lang="ko"><body style="margin:0;background:#f5f5f4;color:#191a1e;font-family:Arial,'Apple SD Gothic Neo',sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:white;border-radius:16px">
<tr><td style="padding:32px 28px 22px;border-bottom:1px solid #ececec;font-size:20px;font-weight:800;letter-spacing:-1px"><span style="color:#fa5822">◉</span> ORBIS <span style="float:right;font-size:11px;letter-spacing:1px;color:#62636a;line-height:25px">CAREER LETTER</span></td></tr>
<tr><td style="padding:28px;font-size:16px;line-height:1.7;word-break:keep-all">
<p style="margin:0">${intro}</p><p style="margin:12px 0 26px">${h(reason)}</p>
<div style="padding:22px;background:#f7f7f6;border-radius:12px">
<strong style="font-size:14px;color:#aa390e">${h(job.company)}</strong>
<h1 style="font-size:23px;line-height:1.35;margin:6px 0">${h(job.title)}</h1>
<div style="font-size:14px;color:#606168">${h(details)}</div>
<a href="${h(job.url)}" style="display:inline-block;margin-top:18px;border-radius:8px;padding:10px 18px;color:white;background:#191a1e;font-size:14px;text-decoration:none">채용 공고 보기 ↗</a></div>
<p style="font-size:14px;color:#606168;margin:20px 0 0">${note}</p></td></tr>
<tr><td style="border-top:1px solid #ececec;padding:18px 28px 24px;font-size:13px;line-height:1.65;color:#686970">${optout}
${unsubscribe ? '<br><a style="color:#444" href="'+h(unsubscribe)+'">공고 안내 수신 거부</a>' : ''}</td></tr></table></td></tr></table></body></html>`;
  return {subject:'[ORBIS] '+role+' 채용 안내', text, html, unsubscribe,
    dm:[intro,reason,role+' 공고를 공유드립니다. 관심 있으시면 아래에서 확인해 주세요.',job.url].join('\n')};
}
