import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { request } from 'node:http';
import { test } from 'node:test';
import { cloudStorage, versionedTransactions } from '../src/core/cloud-store.js';
import { accessHash } from '../src/core/pilot.js';
import { createServer } from '../src/server.js';

test('concurrent writes preserve both operations after a generation conflict', async () => {
  let state = [];
  let generation = 0;
  let conflicts = 0;
  const transact = versionedTransactions({
    load: async () => ({ state: structuredClone(state), generation }),
    save: async (next, prior) => {
      if (prior !== generation) { conflicts += 1; return false; }
      state = next;
      generation += 1;
      return true;
    },
    wait: async () => {},
  });
  const append = value => transact(initial => initial, (initial, persist) => {
    persist([...initial, value]);
    return value;
  });
  assert.deepEqual(await Promise.all([append('first'), append('second')]), ['first', 'second']);
  assert.deepEqual(state, ['first', 'second']);
  assert.equal(conflicts, 1);
});

test('Cloud Storage requests pin object generation and retry a superseded write', async () => {
  const calls = [];
  let generation = 20;
  const transact = cloudStorage('orbis-test-bucket', async (url, options) => {
    calls.push({ url, options });
    if (url.includes('metadata.google.internal')) return Response.json({ access_token: 'test-token', expires_in: 3600 });
    if (url.includes('?fields=generation')) return Response.json({ generation: String(generation) });
    if (url.includes('?alt=media&generation=')) return Response.json({ version: generation });
    if (generation === 20) {
      generation = 21;
      return new Response(null, { status: 412 });
    }
    return Response.json({});
  });
  assert.equal(await transact(state => state, (state, persist) => {
    persist({ version: state.version + 1 });
    return state.version;
  }), 21);
  assert.match(calls[2].url, /alt=media&generation=20$/);
  assert.match(calls[3].url, /ifGenerationMatch=20$/);
  assert.match(calls.at(-1).url, /ifGenerationMatch=21$/);
  assert.deepEqual(JSON.parse(calls.at(-1).options.body), { version: 22 });
  assert.equal(calls.filter(item => item.url.includes('metadata.google.internal')).length, 1);
});

async function start(t, options) {
  const server = createServer(options);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const port = server.address().port;
  return (path, { host, cookie, origin, payload = {} } = {}) => new Promise((resolve, reject) => {
    const req = request({
      hostname: '127.0.0.1', port, path, method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(host && { Host: host }),
        ...(origin && { Origin: origin }), ...(cookie && { Cookie: cookie }) },
    }, response => {
      let body = '';
      response.setEncoding('utf8').on('data', chunk => { body += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, data: JSON.parse(body),
        cookie: response.headers['set-cookie']?.[0]?.split(';')[0] }));
      response.on('error', reject);
    });
    req.on('error', reject);
    req.end(JSON.stringify(payload));
  });
}

test('public instances share sessions and data while the worker only exposes scheduling', async t => {
  const origin = new URL('https://orbis.example.test');
  const operatorKey = randomBytes(32).toString('hex');
  let state = null;
  let generation = '0';
  const transact = versionedTransactions({
    load: async () => ({ state: structuredClone(state), generation }),
    save: async (next, prior) => {
      if (prior !== generation) return false;
      state = structuredClone(next);
      generation = String(Number(generation) + 1);
      return true;
    },
  });
  const options = { pilot: { origin, operatorKey }, transact, automatic: true };
  const first = await start(t, options);
  const second = await start(t, options);
  const worker = await start(t, { ...options, pilot: { origin }, workerOnly: true });
  const headers = { host: origin.host, origin: origin.origin };
  const auth = await first('/api/auth.signIn', { ...headers, payload: { code: operatorKey } });
  assert.equal(auth.status, 200);
  assert.equal((await second('/api/auth.me', { ...headers, cookie: auth.cookie })).data.data.actor.role, 'operator');
  const added = await second('/api/pilot.createAccount', { ...headers, cookie: auth.cookie, payload: {
    role: 'candidate', name: 'cloud test', email: 'pilot-test@example.invalid',
    credential_hash: accessHash(randomBytes(32).toString('hex')), operation_id: randomUUID(),
  } });
  assert.equal(added.status, 200);
  assert.equal((await first('/api/pilot.accounts', { ...headers, cookie: auth.cookie })).data.data[0].id, added.data.data.id);
  assert.equal((await first('/tick', headers)).status, 404);
  assert.equal((await worker('/api/auth.signIn', { ...headers, payload: { code: operatorKey } })).status, 404);
  assert.equal((await worker('/tick')).status, 200);
  const summary = await second('/api/batch.status', { ...headers, cookie: auth.cookie });
  assert.deepEqual(summary.data.data.history.map(run => run.kind), ['outreach', 'collection']);
  await second('/api/auth.signOut', { ...headers, cookie: auth.cookie });
  assert.equal((await first('/api/auth.me', { ...headers, cookie: auth.cookie })).status, 401);
  assert.equal(JSON.stringify(state).includes(auth.cookie.split('=')[1]), false);
});
