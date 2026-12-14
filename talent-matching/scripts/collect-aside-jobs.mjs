import { spawn } from 'node:child_process';
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { canonicalUrl, domestic, isTalentPool, normalizeDetail, salaryEvidence, text } from './aside-jobs/normalize.js';

const here = name => new URL(name, import.meta.url);
const { values: options } = parseArgs({
  options: {
    config: { type: 'string' }, out: { type: 'string' }, sources: { type: 'string' },
    limit: { type: 'string' }, resume: { type: 'boolean' },
  },
});
const output = resolve(options.out ?? '.data/aside-startup-jobs');
const limit = options.limit === undefined ? Infinity : Number(options.limit);
if (options.limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1)) {
  throw new Error('--limit must be a positive integer per source');
}
const config = JSON.parse(await readFile(options.config ?? here('aside-jobs/boards.json'), 'utf8'));
const selected = options.sources?.split(',');
const boards = config.boards.filter(board => board.classification === 'startup'
  && canonicalUrl(board.evidenceUrl) && (!selected || selected.includes(board.id)));
if (!boards.length || (selected && selected.length !== boards.length)) throw new Error('Unknown source ID');
const browserCode = await readFile(here('aside-jobs/browser.js'), 'utf8');
const outputPrefix = 'ORBIS_ASIDE_RESULT ';
const checkpoint = resolve(output, 'checkpoint.jsonl');
const now = Date.now();
const hostsBlocked = new Set();
const state = new Map();
const resumable = new Set(['saved', 'location_unverified', 'open_unverified', 'closed', 'talent_pool']);
let writeQueue = Promise.resolve();

function runAside(tasks) {
  return new Promise((accept, reject) => {
    const process = spawn('aside', ['repl', '--json', '--agent', 'codex', '--title',
      'Collecting public ORBIS job postings', '--file', '-'], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    process.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
    process.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    process.stdin.on('error', reject);
    process.on('error', reject);
    process.on('close', code => {
      try {
        const payload = JSON.parse(stdout);
        const lines = (payload.run?.content ?? []).flatMap(item => (item.text ?? '').split('\n'));
        const results = new Map();
        for (const line of lines.filter(value => value.startsWith(outputPrefix))) {
          try {
            const value = JSON.parse(line.slice(outputPrefix.length));
            results.set(value.key, value);
          } catch { /* An interrupted Aside run can leave a partial final line. */ }
        }
        if (!results.size) throw new Error(payload.run?.error || payload.error || stderr.trim() || 'Aside returned no records');
        accept(results);
      } catch (error) {
        reject(new Error(`Aside returned no usable output (exit ${code}): ${String(error.message).slice(0, 200)}`));
      }
    });
    process.stdin.end(`const orbisAsideTasks = ${JSON.stringify(tasks)};\n${browserCode}`);
  });
}

async function fetchBoard(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(25_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

function candidate(board, values) {
  const url = canonicalUrl(values.url);
  const title = text(values.title);
  const postedByBoard = board.provider !== 'website';
  if (!url || (postedByBoard && !title) || isTalentPool(title)) return null;
  const location = [values.location, ...(values.secondary ?? [])].map(text).filter(Boolean);
  const country = location.find(domestic);
  const global = location.find(value => /(?:remote|anywhere).*(?:worldwide|global|anywhere)|worldwide|globally/i.test(value));
  if (postedByBoard && !country && !global && !domestic(title)) return null;
  const sourceId = String(values.id ?? url);
  return {
    ...values, url, title, sourceId, postedByBoard, company: board.company, provider: board.provider,
    key: `${board.id}:${sourceId}`, location: country || global || location[0] || null,
    applyUrl: values.applyUrl?.startsWith('https://') ? values.applyUrl : null,
  };
}

async function discover(board) {
  const endpoint = encodeURIComponent(board.board ?? '');
  let rows;
  switch (board.provider) {
    case 'greenhouse': {
      const payload = await fetchBoard(`https://boards-api.greenhouse.io/v1/boards/${endpoint}/jobs`);
      rows = payload.jobs.map(job => ({
        id: job.id, title: job.title, url: job.absolute_url, location: job.location?.name,
      }));
      break;
    }
    case 'ashby': {
      const payload = await fetchBoard(`https://api.ashbyhq.com/posting-api/job-board/${endpoint}?includeCompensation=true`);
      rows = payload.jobs.filter(job => job.isListed === true).map(job => ({
        title: job.title, url: job.jobUrl, applyUrl: job.applyUrl, location: job.location,
        secondary: (job.secondaryLocations ?? []).map(item => item.location ?? item.address?.postalAddress?.addressCountry),
        postedAt: job.publishedAt, employment: job.employmentType, workplace: job.workplaceType,
      }));
      break;
    }
    case 'lever': {
      rows = [];
      const pageSize = 100;
      for (let skip = 0; ; skip += pageSize) {
        await delay(1100);
        const jobs = await fetchBoard(`https://api.lever.co/v0/postings/${endpoint}?mode=json&limit=${pageSize}&skip=${skip}`);
        rows.push(...jobs.map(job => ({
          id: job.id, title: job.text, url: job.hostedUrl, applyUrl: job.applyUrl,
          location: job.categories?.location || job.country, secondary: job.categories?.allLocations,
          employment: job.categories?.commitment, workplace: job.workplaceType,
        })));
        if (jobs.length < pageSize) break;
      }
      break;
    }
    case 'website': {
      const pages = (board.listingUrls ?? [board.url]).map((url, index) =>
        ({ ...board, url, kind: 'board', key: `${board.id}:${index}` }));
      const links = new Map();
      for (let index = 0; index < pages.length; index += 4) {
        const batch = pages.slice(index, index + 4);
        const results = await runAside(batch);
        for (const page of batch) {
          const result = results.get(page.key);
          if (result?.status !== 'board') throw new Error(result?.error ?? result?.status ?? 'No listing response');
          for (const link of result.links) {
            if (!links.has(link.url) || link.title) links.set(link.url, link);
          }
        }
      }
      rows = [...links.values()].map(link => ({ title: link.title, url: link.url, listLabel: link.label }));
      break;
    }
    default:
      throw new Error(`Unsupported provider ${board.provider}`);
  }
  const unique = new Map();
  for (const row of rows) {
    const item = candidate(board, row);
    if (item && !unique.has(item.key)) unique.set(item.key, item);
  }
  return { listed: rows.length, candidates: [...unique.values()].slice(0, limit) };
}

async function saveAttempt(candidate, result) {
  const row = { key: candidate.key, checkedAt: new Date().toISOString(), ...result };
  state.set(candidate.key, row);
  writeQueue = writeQueue.then(() => appendFile(checkpoint, JSON.stringify(row) + '\n'));
  await writeQueue;
}

async function collectHost(candidates, lane) {
  const host = new URL(candidates[0].url).hostname;
  await delay(lane * 850);
  for (let start = 0; start < candidates.length; start += 8) {
    const batch = candidates.slice(start, start + 8);
    if (hostsBlocked.has(host)) {
      for (const candidate of batch) await saveAttempt(candidate, { status: 'source_blocked' });
      continue;
    }
    let results;
    try {
      results = await runAside(batch.map(({ key, url }) => ({ key, url, kind: 'job' })));
    } catch (error) {
      console.error(`[Aside] ${host} ${error.message}`);
      results = new Map();
    }
    for (const candidate of batch) {
      const detail = results.get(candidate.key);
      if (detail?.status === 'blocked') hostsBlocked.add(host);
      const unavailable = { status: hostsBlocked.has(host) ? 'source_blocked' : 'unavailable' };
      try {
        await saveAttempt(candidate, detail ? normalizeDetail(candidate, detail, now) : unavailable);
      } catch (error) {
        await saveAttempt(candidate, { status: 'parse_error', error: error.message });
      }
    }
    const end = Math.min(start + 8, candidates.length);
    console.log(`[상세] ${host} ${lane + 1}번 작업 ${end}/${candidates.length}`);
  }
}

async function writeJson(name, value) {
  const path = resolve(output, name);
  await writeFile(path + '.tmp', JSON.stringify(value, null, 2) + '\n');
  await rename(path + '.tmp', path);
}

await mkdir(output, { recursive: true });
if (options.resume) {
  const saved = await readFile(checkpoint, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return '';
  });
  for (const line of saved.trimEnd().split('\n').filter(Boolean)) {
    const row = JSON.parse(line);
    if (resumable.has(row.status) && now - Date.parse(row.checkedAt) < 86_400_000) state.set(row.key, row);
  }
} else {
  await writeFile(checkpoint, '');
}

const listed = new Map();
const discoverProvider = async provider => {
  for (const board of boards.filter(item => item.provider === provider)) {
    try {
      const result = await discover(board);
      listed.set(board.id, result);
      console.log(`[목록] ${board.company} ${result.candidates.length}/${result.listed}`);
    } catch (error) {
      listed.set(board.id, { listed: 0, candidates: [], error: error.message });
      console.error(`[목록] ${board.company} ${error.message}`);
    }
  }
};
await Promise.all([...new Set(boards.map(board => board.provider))].map(discoverProvider));
const groups = new Map();
const candidates = boards.flatMap(board => listed.get(board.id).candidates);
for (const entry of candidates.filter(item => !state.has(item.key))) {
  const host = new URL(entry.url).hostname;
  if (!groups.has(host)) groups.set(host, []);
  groups.get(host).push(entry);
}
const queue = [...groups.values()].flatMap(items => {
  const lanes = Math.min(3, Math.ceil(items.length / 85));
  const laneSize = Math.ceil(items.length / lanes);
  return Array.from({ length: lanes }, (_, lane) => ({
    lane, items: items.slice(lane * laneSize, (lane + 1) * laneSize),
  }));
}).sort((a, b) => b.items.length - a.items.length);
await Promise.all(Array.from({ length: 6 }, async () => {
  while (queue.length) {
    const next = queue.shift();
    await collectHost(next.items, next.lane);
  }
}));

const counts = {};
let duplicates = 0;
const jobsByUrl = new Map();
const fingerprints = new Map();
const sources = boards.map(board => {
  const boardResult = listed.get(board.id);
  return {
    id: board.id, company: board.company, provider: board.provider, url: board.url, evidence_url: board.evidenceUrl,
    listings: boardResult.listed, candidates: boardResult.candidates.length, statuses: {},
    ...(boardResult.error ? { error: boardResult.error } : {}),
  };
});
const sourcesById = new Map(sources.map(source => [source.id, source]));
for (const item of candidates) {
  const result = state.get(item.key);
  let status = result?.status ?? 'unavailable';
  if (status === 'saved') {
    const job = result.posting;
    job.salary_evidence = salaryEvidence(job.salary_evidence);
    const fingerprint = JSON.stringify([job.company, job.title, job.location, job.duties]).toLowerCase();
    const existingSource = fingerprints.get(fingerprint);
    const repeatedOnAnotherPlatform = job.duties.length > 0 && existingSource && existingSource !== job.source;
    if (jobsByUrl.has(job.source_url) || repeatedOnAnotherPlatform) {
      duplicates++;
      status = 'duplicate';
    } else {
      jobsByUrl.set(job.source_url, job);
      if (job.duties.length) fingerprints.set(fingerprint, job.source);
    }
  }
  counts[status] = (counts[status] ?? 0) + 1;
  const sourceStatuses = sourcesById.get(item.key.split(':')[0]).statuses;
  sourceStatuses[status] = (sourceStatuses[status] ?? 0) + 1;
}
const jobs = [...jobsByUrl.values()];
const coverage = Object.fromEntries(['duties', 'qualifications', 'preferred_qualifications', 'experience', 'salary_evidence']
  .map(field => [field, jobs.filter(job => job[field].length > 0).length]));
coverage.salary = jobs.filter(job => job.salary).length;
const catalog = {
  started_at: new Date(now).toISOString(), finished_at: new Date().toISOString(),
  jobs: jobs.length, companies: new Set(jobs.map(job => job.company)).size,
  candidates: candidates.length, duplicates, counts, coverage, sources,
};
await writeJson('jobs.json', jobs);
await writeJson('catalog.json', catalog);
console.log(JSON.stringify({ jobs: catalog.jobs, companies: catalog.companies, duplicates, counts, coverage, output }));
if (!jobs.length) process.exitCode = 1;
