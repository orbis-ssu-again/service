import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createService } from '../src/core/service.js';

const baseline = Date.parse('2026-12-01T00:00:00Z');
const write = (service, actor, operation, args) =>
  service.run(operation, actor, { ...args, operation_id: randomUUID() });

test('예약 수집 뒤 매칭하고 양쪽 제안을 한 번씩 기록', () => {
  let time = baseline;
  const service = createService({ automatic: true, intervals: { collection: 6_000, outreach: 1_000 }, clock: () => time });
  const ops = service.actor('ops');
  const status = () => service.run('batch.status', ops, {});
  assert.equal(status().history.length, 0);
  service.tick();
  assert.deepEqual(status().history.map(item => item.kind), ['outreach', 'collection']);
  assert.equal(status().catalog.candidates, 4);
  assert.equal(status().catalog.companies, 2);
  assert.equal(status().history[0].stats.eligible, 1);
  assert.equal(status().history[0].stats.needs_confirmation, 1);
  assert.equal(status().history[0].stats.blocked, 2);
  assert.equal(status().total_messages, 2);
  assert.deepEqual(status().messages.map(message => message.recipient), ['candidate', 'company']);
  assert.doesNotMatch(JSON.stringify(status().messages), /@example\.invalid/);
  time += 1000;
  service.tick();
  assert.equal(status().history[0].stats.duplicate, 1);
  assert.equal(status().history[0].stats.simulated, 0);
  write(service, ops, 'batch.pause', { paused: true });
  time += 12000;
  service.tick();
  assert.equal(status().history.length, 3);
  assert.equal(status().scheduled.outreach.next_at, null);
  write(service, ops, 'batch.pause', { paused: false });
  service.tick();
  assert.equal(status().history.length, 5);
  assert.equal(status().total_messages, 2);
});

test('수집 이후 철회·버전 변경·운영 중지와 역할 제한을 배치에 적용', () => {
  const service = createService();
  const ops = service.actor('ops');
  const candidate = service.actor('candidate-1');
  const run = kind => write(service, ops, 'batch.run', { kind });
  assert.throws(() => run('outreach'), { code: 'ACTION_BLOCKED' });
  assert.throws(() => service.run('batch.status', candidate, {}), { code: 'FORBIDDEN' });
  assert.throws(() => write(service, candidate, 'batch.run', { kind: 'collection' }), { code: 'FORBIDDEN' });
  run('collection');
  write(service, candidate, 'protection.withdraw', { purpose: 'internal_match' });
  assert.equal(run('outreach').stats.simulated, 0);
  const draft = service.run('candidate.readDraft', candidate, {});
  write(service, candidate, 'candidate.saveDraft', { version: draft.version, fields: draft.fields });
  assert.equal(run('outreach').stats.stale, 2);
  assert.equal(run('collection').stats.updated, 1);
  write(service, ops, 'protection.stop', { paused: true });
  assert.throws(() => run('outreach'), { code: 'ACTION_BLOCKED' });
  assert.equal(service.run('batch.status', ops, {}).total_messages, 0);
});
