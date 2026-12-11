import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { collectStartupJobs } from '../scripts/collect-startup-jobs.mjs';

test('공개 상태와 국내 근무지, 기업 규모, 중복을 검증하고 기존 공고 형식으로 저장한다', async t => {
  const out = await mkdtemp(join(tmpdir(), 'orbis-startup-jobs-'));
  t.after(() => rm(out, { force: true, recursive: true }));
  const companies = [{
    id: 'sample', name: '합성 스타트업', classification: 'startup',
    evidence_url: 'https://example.test/company', provider: 'lever', board: 'sample',
  }, {
    id: 'enterprise', classification: 'enterprise', provider: 'lever', board: 'large',
  }, {
    id: 'midmarket', classification: 'midmarket', provider: 'lever', board: 'mid',
  }];
  const active = {
    id: 'job-1', text: 'Backend Engineer', hostedUrl: 'https://jobs.lever.co/sample/job-1',
    categories: { location: 'Seoul, South Korea', commitment: '정규직' }, workplaceType: 'hybrid',
    lists: [{ text: 'Minimum Qualifications', content: 'Java, 1–2 years of experience.' }],
  };
  let requests = 0;
  const request = async url => {
    assert.match(url, /\/postings\/sample\?/);
    requests += 1;
    return Response.json([active, active,
      { ...active, id: 'talent', text: 'Talent Pool' },
      { ...active, id: 'remote', hostedUrl: 'https://jobs.lever.co/sample/job-2', categories: { location: 'Tokyo' } }]);
  };
  const report = await collectStartupJobs({ companies, out, request });
  assert.equal(requests, 1);
  assert.equal(report.companies[0].open_in_korea, 1);
  assert.deepEqual(report.excluded.map(item => item.id), ['enterprise', 'midmarket']);
  assert.deepEqual(report.errors, []);
  const file = JSON.parse(await readFile(join(out, 'sample.json'), 'utf8'));
  assert.equal(file.format, 'orbis-partner-postings/0.1');
  assert.deepEqual(file.postings[0].required_skills, ['java']);
  assert.deepEqual(file.postings[0].experience_years, { min: 1, max: 2 });
});
