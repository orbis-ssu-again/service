#!/usr/bin/env node
// 협력 기업 공고 JSON을 등록 이력과 비교해 미리보기를 출력한다. 파일을 쓰거나 서버를 호출하지 않는다.
//   npm run intake:preview -- <공고.json> [--registry <등록이력.json>] [--json]
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ACTION_LABELS, IntakeFileError, planImport } from './plan.js';

const APPLY_LABELS = { pending: '적용 대기', needs_info: '보완 후 적용' };

function readJson(path, label) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new IntakeFileError(label + ' 파일을 읽지 못했습니다: ' + path + (error.code ? ' (' + error.code + ')' : ''));
  }
}

export function parseArgs(argv) {
  const options = { file: null, registry: null, json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--json') options.json = true;
    else if (arg === '--registry') options.registry = argv[++index];
    else if (!options.file) options.file = arg;
    else throw new IntakeFileError('알 수 없는 인자입니다: ' + arg);
  }
  if (!options.file) throw new IntakeFileError('공고 JSON 파일 경로가 필요합니다.');
  if (options.registry === undefined) throw new IntakeFileError('--registry 뒤에 등록 이력 파일 경로가 필요합니다.');
  return options;
}

function label(item) {
  return item.needs_info && item.action !== 'needs_info'
    ? ACTION_LABELS[item.action] + '·' + ACTION_LABELS.needs_info : ACTION_LABELS[item.action];
}

export function formatPlan(plan) {
  const org = plan.organization;
  const lines = [
    'ORBIS 공고 가져오기 미리보기 · ' + (org.name ?? org.source_id) + ' (' + (org.org_id ?? '기업 연결 필요') + ')',
    Object.entries(ACTION_LABELS).map(([key, name]) => name + ' ' + plan.summary[key]).join(' · '),
    '',
  ];
  for (const item of plan.items) {
    const parts = ['[' + label(item) + ']', item.source_id ?? '(식별자 없음)'];
    if (item.title) parts.push(item.title);
    if (item.position_id) parts.push('→ ' + item.position_id);
    lines.push(parts.join(' '));
    if (item.changed_fields.length) lines.push('    바뀐 항목: ' + item.changed_fields.join(', '));
    if (item.matching_stop) lines.push('    매칭 중단 대상');
    if (item.reason) lines.push('    사유: ' + { same_file: '같은 파일 안에서 중복', unchanged: '재수집, 변경 없음', already_closed: '이미 종료됨', closed_unregistered: '등록되지 않은 종료 공고' }[item.reason]);
    if (item.unknown_skills.length) lines.push('    확인할 기술명: ' + item.unknown_skills.join(', '));
    for (const question of item.questions) lines.push('    ' + (question.blocking ? '보완 필요' : '확인 질문') + ': ' + question.question);
    if (item.notes.length && item.fields?.status === 'open') lines.push('    표시: ' + item.notes.join(', '));
    if (item.apply_state) lines.push('    상태: ' + APPLY_LABELS[item.apply_state]);
  }
  lines.push('', '미리보기는 아무것도 저장하지 않습니다. 적용 대기 항목은 리드가 예약 배치에 반영합니다.');
  return lines.join('\n');
}

export function main(argv = process.argv.slice(2), { log = console.log, error = console.error } = {}) {
  try {
    const options = parseArgs(argv);
    const plan = planImport({
      file: readJson(options.file, '공고'),
      registry: options.registry ? readJson(options.registry, '등록 이력') : undefined,
    });
    log(options.json ? JSON.stringify(plan, null, 2) : formatPlan(plan));
    return 0;
  } catch (failure) {
    if (!(failure instanceof IntakeFileError)) throw failure;
    error(failure.message + (failure.fields.length ? ' · ' + failure.fields.join(', ') : ''));
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
