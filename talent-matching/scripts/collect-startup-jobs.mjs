import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { normalizeChoice } from '../public/features/position-intake.js';
import { planImport } from '../src/features/position-intake/plan.js';

const pageSize = 100;
const korea = /\b(?:korea|seoul|pangyo|gyeonggi|incheon|busan|daejeon|seongnam|suwon|daegu|gwangju|jeju)\b|한국|대한민국|서울|판교|경기|인천|부산|대전|성남|수원|대구|광주|제주/i;
const talentPool = /talent\s*pool|open application|general application|expression of interest|인재\s*풀|상시 인재 등록/i;
const requiredHeading = /자격\s*요건|필수\s*(?:요건|기술)|이런 분을 찾|minimum qualifications|requirements|what you.ll need|who you are/i;
const preferredHeading = /우대\s*(?:사항|요건)|preferred qualifications|nice to have|bonus points/i;
const dutiesHeading = /주요\s*업무|담당\s*업무|what you.ll do|responsibilities/i;
const skills = {
  java: /\bjava\b/i, javascript: /\bjavascript\b/i, typescript: /\btypescript\b/i,
  spring: /\bspring(?: boot)?\b/i, nodejs: /\bnode\s*\.?\s*js\b/i, python: /\bpython\b/i,
  sql: /\bsql\b/i, react: /\breact\b/i, docker: /\bdocker\b/i, kotlin: /\bkotlin\b/i,
};

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function httpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url : null;
  } catch { return null; }
}

function sourceType(company) {
  if (company.classification !== 'startup' || !httpsUrl(company.evidence_url)) return 'excluded';
  if (!/^[a-z0-9-]+$/.test(company.id) || !text(company.name) || !/^[A-Za-z0-9_-]+$/.test(company.board)
    || !['lever', 'ashby'].includes(company.provider)) return 'invalid';
  return 'collect';
}

async function getJson(url, request) {
  const response = await request(url, {
    headers: { Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error('HTTP ' + response.status);
  }
  return response.json();
}

async function postings(company, request) {
  if (company.provider === 'ashby') {
    const body = await getJson('https://api.ashbyhq.com/posting-api/job-board/' + company.board + '?includeCompensation=true', request);
    if (!Array.isArray(body.jobs)) throw new Error('Ashby 응답 형식이 바뀌었습니다.');
    return body.jobs;
  }
  const jobs = [];
  for (let skip = 0; skip < 1000; skip += pageSize) {
    if (skip) await wait(1100);
    const page = await getJson('https://api.lever.co/v0/postings/' + company.board
      + '?mode=json&limit=' + pageSize + '&skip=' + skip, request);
    if (!Array.isArray(page)) throw new Error('Lever 응답 형식이 바뀌었습니다.');
    jobs.push(...page);
    if (page.length < pageSize) return jobs;
  }
  throw new Error('공개 공고 페이지 한도를 넘었습니다.');
}

function sectionContent(sections, heading) {
  return sections.filter(section => heading.test(text(section.text)))
    .map(section => text(section.content).replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ')).join(' ').replace(/\s+/g, ' ').trim();
}

function requirements(identified) {
  return Object.keys(skills).filter(skill => skills[skill].test(identified));
}

function sectionsFor(job) {
  if (Array.isArray(job.lists)) return job.lists;
  const parts = text(job.descriptionHtml).split(/<h[2-4][^>]*>([\s\S]*?)<\/h[2-4]>/i);
  const sections = [];
  for (let index = 1; index + 1 < parts.length; index += 2) {
    sections.push({ text: parts[index].replace(/<[^>]*>/g, ' '), content: parts[index + 1] });
  }
  return sections;
}

function exactExperience(requirementsText) {
  const pair = requirementsText.match(/(\d{1,2})\s*년?\s*(?:~|–|-)\s*(\d{1,2})\s*(?:년|years?\b)/i);
  if (!pair || +pair[1] > +pair[2] || +pair[2] > 50) return undefined;
  return { min: +pair[1], max: +pair[2] };
}

function classifyRole(title) {
  if (/백엔드|back[ -]?end/i.test(title)) return 'backend';
  if (/프론트|front[ -]?end/i.test(title)) return 'frontend';
  if (/풀스택|full[ -]?stack/i.test(title)) return 'fullstack';
  if (/android|\bios\b|모바일|mobile/i.test(title)) return 'app';
  if (/\b(?:AI|ML)\b.*\b(?:engineer|scientist|research)\b|머신러닝|데이터\s*(?:과학자|엔지니어)/i.test(title)) return 'data_ai';
  return undefined;
}

function postFrom(company, job, checkedAt) {
  if (!job || typeof job !== 'object') return null;
  const lever = company.provider === 'lever';
  if (!lever && job.isListed !== true) return null;
  const title = text(lever ? job.text : job.title);
  const id = text(job.id);
  const source = httpsUrl(lever ? job.hostedUrl : job.jobUrl);
  const apply = httpsUrl(job.applyUrl);
  const locations = lever ? [job.categories?.location, ...(job.categories?.allLocations ?? [])]
    : [job.location, ...(job.secondaryLocations ?? []).map(item => item.location)];
  const koreanLocations = [...new Set(locations.map(text).filter(value => korea.test(value)))];
  const explicitlyKorean = /^(?:KR|KOR|South Korea|Republic of Korea)$/i.test(text(lever ? job.country : job.address?.postalAddress?.addressCountry));
  if (!id || !title || !source || talentPool.test(title) || (!koreanLocations.length && !explicitlyKorean)) return null;

  const location = koreanLocations.join(' · ') || '대한민국';
  const region = /판교|pangyo/i.test(location) ? 'pangyo' : /서울|seoul/i.test(location) ? 'seoul'
    : /인천|incheon/i.test(location) ? 'incheon' : /경기|gyeonggi/i.test(location) ? 'gyeonggi' : undefined;
  const rawEmployment = text(lever ? job.categories?.commitment : job.employmentType);
  const employment = normalizeChoice('employment', rawEmployment)
    ?? (/정규직/i.test(rawEmployment) ? 'permanent' : /전환형\s*인턴/i.test(rawEmployment) ? 'conversion_intern'
      : /인턴|^internship$/i.test(rawEmployment) ? 'intern' : /계약직|^contract$/i.test(rawEmployment) ? 'contract' : undefined);
  const rawMode = text(job.workplaceType).toLowerCase().replace(/[-\s]/g, '');
  const workMode = ['onsite', 'hybrid', 'remote'].includes(rawMode) ? rawMode : undefined;
  const sections = sectionsFor(job);
  const requiredText = sectionContent(sections, requiredHeading);
  const required = requirements(requiredText);
  const preferred = requirements(sectionContent(sections, preferredHeading)).filter(skill => !required.includes(skill));
  const duties = sectionContent(sections, dutiesHeading);
  const experience = exactExperience(requiredText);
  const published = new Date((lever ? job.createdAt : job.publishedAt) ?? NaN);
  const pay = job.compensation?.summaryComponents?.find(item =>
    item.currencyCode === 'KRW' && /^(year|annual)$/i.test(item.interval)
    && Number.isSafeInteger(item.minValue) && Number.isSafeInteger(item.maxValue)
    && item.minValue > 0 && item.maxValue >= item.minValue && item.maxValue <= 1_000_000_000);
  source.search = '';
  source.hash = '';
  return {
    source_id: id, status: 'open', title: title.slice(0, 160), source_url: source.href, apply_url: apply?.href ?? source.href,
    published_at: Number.isFinite(+published) ? published.toISOString() : null, checked_at: checkedAt,
    location, employment_label: rawEmployment || null, role: classifyRole(title), region,
    work_mode: workMode, employment,
    ...(experience && { experience_years: experience }),
    ...(duties && { duties: duties.split(/(?<=[.!?])\s+/)[0].split(/\s+/).slice(0, 20).join(' ').slice(0, 220) }),
    ...(required.length && { required_skills: required }), ...(preferred.length && { preferred_skills: preferred }),
    ...(pay && { compensation: { public: true, min: pay.minValue, max: pay.maxValue } }),
  };
}

async function writeJson(directory, filename, data) {
  const target = join(directory, filename);
  const temp = target + '.' + randomUUID();
  await writeFile(temp, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
  await rename(temp, target);
}

export async function collectStartupJobs({ companies, out, request = fetch, time = Date.now() }) {
  if (!Array.isArray(companies) || companies.some(company => !company?.id)
    || new Set(companies.map(company => company.id)).size !== companies.length) {
    throw new Error('중복 없는 기업 소스 목록이 필요합니다.');
  }
  await mkdir(out, { recursive: true });
  const checkedAt = new Date(time).toISOString();
  const catalog = { checked_at: checkedAt, companies: [], excluded: [], errors: [] };
  for (const company of companies) {
    const type = sourceType(company);
    if (type !== 'collect') {
      catalog[type === 'invalid' ? 'errors' : 'excluded'].push({ id: company.id, classification: company.classification });
      continue;
    }
    try {
      const rows = await postings(company, request);
      const unique = new Map();
      for (const row of rows) {
        const post = postFrom(company, row, checkedAt);
        if (post && !unique.has(post.source_url)) unique.set(post.source_url, post);
      }
      const file = {
        format: 'orbis-partner-postings/0.1',
        organization: { source_id: company.id, name: company.name },
        postings: [...unique.values()],
      };
      const filename = company.id + '.json';
      const preview = planImport({ file });
      await writeJson(out, filename, file);
      catalog.companies.push({
        id: company.id, name: company.name, classification_evidence: company.evidence_url,
        provider: company.provider, open_in_korea: file.postings.length, intake_file: filename,
        needs_review: preview.items.filter(item => item.needs_info).length,
      });
    } catch (error) {
      catalog.errors.push({ id: company.id, message: error.message });
    }
  }
  await writeJson(out, 'catalog.json', catalog);
  return catalog;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const defaultConfig = fileURLToPath(new URL('./startup-sources.json', import.meta.url));
  const config = process.argv[2] ?? defaultConfig;
  const out = process.argv[3] ?? '.data/startup-jobs';
  const { companies } = JSON.parse(await readFile(config, 'utf8'));
  const result = await collectStartupJobs({ companies, out });
  console.log(JSON.stringify({
    out, boards: result.companies.length, open_in_korea: result.companies.reduce((sum, company) => sum + company.open_in_korea, 0),
    excluded: result.excluded.length, errors: result.errors,
  }, null, 2));
  if (result.errors.length) process.exitCode = 1;
}
