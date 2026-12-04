import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { previewCandidateImport } from './preview.js';

const readJson = async path => JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));

const labels = { ready: '유효', needs_review: '보완 필요', duplicates: '중복' };

try {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { history: { type: 'string' }, json: { type: 'boolean' } },
  });
  if (positionals.length !== 1) {
    throw new Error('사용법: npm run candidate:preview -- <내보내기.json> [--history <처리이력.json>] [--json]');
  }
  const [file, history] = await Promise.all([readJson(positionals[0]), values.history && readJson(values.history)]);
  const result = previewCandidateImport(file, history);
  if (values.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    for (const [group, label] of Object.entries(labels)) {
      console.log(label + ' ' + result[group].length + '건');
      for (const item of result[group]) {
        console.log('  #' + item.row + ' ' + (item.source_ref ?? '(출처 참조 없음)')
          + (item.issues.length ? ' · ' + item.issues.join(', ') : ' · 인계 준비'));
      }
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
