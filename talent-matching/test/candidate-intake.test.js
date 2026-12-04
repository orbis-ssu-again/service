import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { NOTICE_VERSION, confirmed } from '../public/contract.js';
import { validateFields } from '../src/core/records.js';
import {
  EXPORT_FORMAT, normalizeCandidateInput, previewCandidateImport,
} from '../src/features/candidate-intake/preview.js';

const examples = new URL('../src/features/candidate-intake/examples/', import.meta.url);
const readExample = async name => JSON.parse(await readFile(new URL(name, examples), 'utf8'));

test('Java와 JavaScript를 구분하고 0개월, 미정, 자체 신고 프로젝트를 보존한다', async () => {
  const file = await readExample('partner-export.json');
  const { source_ref, fields, issues } = normalizeCandidateInput(file.records[0]);
  assert.equal(source_ref, 'synth:ready');
  assert.deepEqual(issues, []);
  assert.deepEqual(fields.skills, confirmed(['java', 'javascript']));
  assert.deepEqual(fields.experience_months, confirmed(0));
  assert.deepEqual(fields.available_from, { status: 'undecided' });
  assert.deepEqual(fields.work_modes, confirmed(['hybrid']));
  assert.deepEqual(fields.evidence[0].skills, ['java', 'javascript']);
  assert.equal(validateFields('candidate', fields).evidence[0].source, 'self_reported');
});

test('스키마 오류와 확인에 필요한 보완 사항을 구분하고 정상 필드를 보존한다', () => {
  const file = { format: EXPORT_FORMAT, records: [
    { source_ref: 'unknown-skill', intent: 'active', skills: ['Java', '미등록 기술'], role: 'backend',
      available_from: '2027-02-30', experience_months: 48, work_modes: { invalid: true } },
    null,
  ] };
  const { needs_review } = previewCandidateImport(file);
  assert.equal(needs_review.length, 2);
  const first = needs_review[0];
  assert.deepEqual(first.fields.skills, { status: 'partial' });
  assert.deepEqual(first.fields.experience_months, confirmed(48));
  assert.deepEqual(first.fields.available_from, { status: 'unanswered' });
  assert.deepEqual(first.validation.schema_issues, ['skills', 'work_modes', 'available_from']);
  assert.deepEqual(first.validation.profile_issues, ['experience_months', 'excluded_org_ids', 'prior_position_ids']);
  assert.ok(needs_review[1].issues.includes('source_ref'));
  assert.equal(needs_review[1].fields.intent, 'undecided');
  for (const item of needs_review) validateFields('candidate', item.fields);
});

test('파일 중복과 처리 이력을 구분하고 동의나 본인 확인이 없으면 인계를 보류한다', async () => {
  const file = await readExample('partner-export.json');
  const history = await readExample('processed-history.json');
  const result = previewCandidateImport(file, history);
  assert.deepEqual(result.ready.map(item => item.source_ref), ['synth:ready']);
  assert.deepEqual(result.duplicates.map(item => [item.row, item.source_ref]), [
    [2, 'synth:repeated'], [3, 'synth:repeated'], [4, 'synth:processed'],
  ]);
  assert.ok(result.duplicates[0].issues.includes('duplicate_file'));
  assert.ok(result.duplicates[2].issues.includes('duplicate_history'));
  const [missing] = result.needs_review;
  assert.deepEqual(missing.validation, {
    schema: 'valid', schema_issues: [], profile_issues: ['intent', 'roles', 'experience_months'],
  });
  assert.deepEqual(missing.issues, ['intent', 'roles', 'experience_months', 'self_confirmed', 'internal_match_consent']);

  const unverified = previewCandidateImport({ ...file, notice_version: 'pilot-notice/old', records: [file.records[0]] });
  assert.equal(unverified.ready.length, 0);
  assert.deepEqual(unverified.needs_review[0].consents, {
    collection: 'unverified', internal_match: 'unverified', notice_version: null,
  });
  const missingRole = { ...file.records[0], role: null, internal_match_consent: false };
  const blocked = previewCandidateImport({ format: EXPORT_FORMAT, notice_version: NOTICE_VERSION, records: [missingRole] });
  assert.deepEqual(blocked.needs_review[0].issues, ['roles', 'internal_match_consent']);
  assert.equal(blocked.needs_review[0].consents.internal_match, 'declined');
});

test('CLI는 확인할 결과와 인계용 JSON을 출력하고 잘못된 이력을 거절한다', async () => {
  const args = ['src/features/candidate-intake/cli.js', 'src/features/candidate-intake/examples/partner-export.json',
    '--history', 'src/features/candidate-intake/examples/processed-history.json'];
  const options = { cwd: new URL('../', import.meta.url), encoding: 'utf8' };
  const output = execFileSync(process.execPath, args, options);
  assert.match(output, /유효 1건/);
  assert.match(output, /보완 필요 1건/);
  assert.match(output, /중복 3건/);
  assert.equal(JSON.parse(execFileSync(process.execPath, [...args, '--json'], options)).ready.length, 1);
  assert.throws(() => previewCandidateImport({ format: EXPORT_FORMAT, records: [] }, { processed_source_refs: [null] }),
    /processed_source_refs/);
  assert.throws(() => previewCandidateImport({ records: [] }), /JSON 형식/);
});
