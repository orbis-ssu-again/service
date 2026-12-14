const categories = [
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
export function proposal(job, reason) {
  return {
    subject: '[ORBIS] ' + job.company + ' ' + job.title + ' 채용 공고를 공유드립니다',
    text: ['안녕하세요. 스타트업 채용 정보를 연결하는 ORBIS 팀입니다.', reason,
      job.company + '의 ' + job.title + ' 공고를 공유드립니다.',
      '채용 조건 확인과 지원은 아래 기업 공식 페이지에서 직접 하실 수 있습니다.', job.url,
      'ORBIS가 독립적으로 찾아드린 공개 공고이며, 지원 여부는 자유롭게 결정하시면 됩니다.',
      '추가 연락을 원하지 않으시면 이 메일에 수신 거부라고 답장해 주세요. 감사합니다.'].join('\n\n'),
  };
}
