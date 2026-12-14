import { execFileSync } from 'node:child_process';
import { readFile, mkdir, writeFile, rename } from 'node:fs/promises';
import { isIP } from 'node:net';
import { openings } from '../public/features/openings.js';
import { recommend, roles } from '../public/features/recommend.js';

const file = process.argv[2];
if (!file) throw Error('공개 포트폴리오 목록 JSON 파일을 지정하세요.');
const profiles = JSON.parse(await readFile(file, 'utf8'));
if (!Array.isArray(profiles) || profiles.length > 50) throw Error('한 번에 최대 50개까지 검토할 수 있습니다.');
const skills = [...new Set(openings.flatMap(row => row.skills))];
const output = [];
const seen = new Set();
for (const { url, role, experience = '' } of profiles) {
  const source = new URL(url);
  if (source.protocol !== 'https:' || source.username || source.password || source.port
    || isIP(source.hostname) || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(source.hostname)
    || /\.(?:local|internal|localhost)$/.test(source.hostname) || !roles.includes(role)
    || (experience !== '' && (!Number.isInteger(experience) || experience < 0 || experience > 50))) {
    throw Error('공개 HTTPS 주소, 지원 직무와 경력을 확인하세요.');
  }
  if (seen.has(source.href)) continue;
  seen.add(source.href);
  const input = `
    const pageToReview = await openTab(${JSON.stringify(source.href)});
    try {
      const state = await snapshot(pageToReview, {interactive:true});
      if (!/captcha|access denied|verify you are human/i.test(state.tree)) {
        const summary = await pageToReview.evaluate(terms=>{
          const text = document.body.innerText.toLowerCase();
          const looking = /구직\\s*중|available for work|open to work|looking for (?:new )?opportunities/.test(text);
          const welcomes = /편하게 연락|연락.*환영|채용 제안.*받|feel free to (?:reach out|contact)/.test(text);
          const closed = /구직 종료|구직 중이 아닙니다|not (?:currently )?(?:available|open to work|looking)/.test(text);
          const contact = [...document.querySelectorAll('a[href^="mailto:"]')].some(link => link.getClientRects().length);
          if (!looking || !welcomes || closed || !contact) return null;
          const words = new Set(text.split(/[^a-z0-9+#.]+/).map(word=>word.replace(/\\.$/,'')));
          return terms.filter(term=>/[ 가-힣]/.test(term) ? text.includes(term.toLowerCase()) : words.has(term.toLowerCase()));
        }, ${JSON.stringify(skills)});
        console.log('PROFILE_REVIEW ' + JSON.stringify(summary));
      }
    } finally { await closeTab(pageToReview); }
  `;
  try {
    const response = JSON.parse(execFileSync('aside', ['repl','--json','--agent','codex','--title',
      'Reviewing a public recruiting portfolio','--file','-'],{ input, encoding:'utf8', timeout:125000 }));
    const line = response.run.content.flatMap(block=>block.text.split('\n')).find(row=>row.startsWith('PROFILE_REVIEW '));
    if (!line) throw Error('Portfolio unavailable');
    const matched = JSON.parse(line.slice('PROFILE_REVIEW '.length));
    if (!matched?.length) continue;
    const ranked = recommend(openings,{role,experience,skills:matched.join(',')})
      .filter(row=>row.matches.length >= 2 && !/전문연구요원/.test(row.job.title)
        && (experience !== '' || row.job.years[0] === 0 && row.job.years[1] === null)).slice(0,5);
    if (ranked.length) output.push({ url: source.href, role, experience, skills:matched, checked_at:new Date().toISOString(),
      suggestions:ranked.map(({job,matches})=>({id:job.id,company:job.company,title:job.title,url:job.url,matches})) });
  } catch {
    console.error('검토 불가', source.hostname);
    process.exitCode=1;
  }
}
await mkdir('.data',{recursive:true});
const target = '.data/portfolio-review.json';
const temp = target + '.' + process.pid;
await writeFile(temp,JSON.stringify(output,null,2)+'\n',{mode:0o600,flag:'wx'});
await rename(temp,target);
console.log('검토한 공개 페이지', seen.size, '제안 후보',output.length);
