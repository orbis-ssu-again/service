import { createServer as httpServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApiError, requireThat } from './core/errors.js';
import { DEFAULT_INTERVALS } from './core/automation.js';
import { seed } from './core/fixtures.js';
import { createService } from './core/service.js';
import { SCHEMA_VERSION, TAXONOMY_VERSION, NOTICE_VERSION } from '../public/contract.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const contentType = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  jpg: 'image/jpeg',
};
const securityHeaders = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
};
const appPaths = new Set(['/', '/subscribe', '/candidate', '/company', '/matches']);

function dataFile(filename, options) {
  if (!filename) return createService(options);
  function persist(state) {
    mkdirSync(dirname(filename), { recursive: true, mode: 0o700 });
    const temp = filename + '.' + randomUUID();
    try {
      writeFileSync(temp, JSON.stringify(state, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
      renameSync(temp, filename);
    } finally {
      rmSync(temp, { force: true });
    }
  }
  let initial;
  try {
    initial = JSON.parse(readFileSync(filename, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    initial = seed();
  }
  if (initial?.format !== 1) throw new Error('지원되지 않는 ORBIS 데이터 파일 형식입니다.');
  // Older pilot files already have the scenarios below. Add only the empty registration account.
  if (!Object.hasOwn(initial.accounts, 'candidate-5')) {
    const fixtures = seed();
    for (const collection of ['accounts', 'profiles', 'contacts']) {
      initial[collection]['candidate-5'] = fixtures[collection]['candidate-5'];
    }
  }
  const service = createService({ ...options, initial, persist });
  persist(initial);
  return service;
}

function send(response, status, body, type = 'application/json; charset=utf-8') {
  response.writeHead(status, { ...securityHeaders, 'Content-Type': type });
  response.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
}

async function input(request) {
  requireThat(request.headers['content-type']?.split(';')[0] === 'application/json',
    'INVALID_REQUEST', 415, 'application/json이 필요합니다.');
  const max = 65536;
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size <= max) chunks.push(chunk);
  }
  requireThat(size <= max, 'INVALID_REQUEST', 413, '요청 크기가 제한을 초과했습니다.');
  try {
    const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) throw new Error();
    return payload;
  } catch {
    throw new ApiError('INVALID_REQUEST', 400, 'JSON 객체가 필요합니다.');
  }
}

export function createServer({ filename = null, automatic = false, intervals = DEFAULT_INTERVALS } = {}) {
  const services = { api: dataFile(filename, { automatic, intervals }), mock: createService({ mock: true, intervals }) };
  const sessions = new Map();
  const lifetime = 8 * 60 * 60 * 1000;
  const server = httpServer(async (request, response) => {
    try {
      const host = request.headers.host;
      requireThat(/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host ?? ''),
        'FORBIDDEN', 403, '로컬 데모 주소로 접속해주세요.');
      const origin = request.headers.origin;
      requireThat(!origin || origin === 'http://' + host, 'FORBIDDEN', 403, '같은 주소에서만 요청할 수 있습니다.');
      const { pathname } = new URL(request.url, 'http://' + host);
      if (request.method === 'GET' && pathname === '/health') {
        return send(response, 200, { ok: true, mode: 'local_demo', schema_version: SCHEMA_VERSION });
      }
      const route = pathname.match(/^\/(api|mock)\/([A-Za-z]+\.[A-Za-z]+)$/);
      if (route) {
        requireThat(request.method === 'POST', 'INVALID_REQUEST', 405, 'POST로 요청해주세요.');
        const [, mode, operation] = route;
        const service = services[mode];
        const args = await input(request);
        let data;
        if (operation === 'subscription.apply') {
          data = service.run(operation, { id: 'subscription-public', role: 'public' }, args);
        } else if (operation === 'demo.accounts') {
          data = service.accounts();
        } else if (operation === 'demo.signIn') {
          const actor = service.actor(args.account_id);
          requireThat(actor, 'NOT_FOUND', 404, '합성 계정을 찾을 수 없습니다.');
          const token = randomUUID();
          const time = Date.now();
          for (const [key, session] of sessions) {
            if (session.expires <= time) sessions.delete(key);
          }
          sessions.set(token, { actor, mode, expires: time + lifetime });
          data = { token, actor, mode, schema_version: SCHEMA_VERSION, taxonomy_version: TAXONOMY_VERSION,
            notice_version: NOTICE_VERSION };
        } else {
          const token = request.headers.authorization?.match(/^Bearer ([a-f0-9-]+)$/)?.[1];
          const session = sessions.get(token);
          requireThat(session?.mode === mode && session.expires > Date.now(),
            'UNAUTHENTICATED', 401, '이 환경의 합성 계정으로 접속해주세요.');
          if (operation === 'demo.signOut') {
            sessions.delete(token);
            data = { signed_out: true };
          } else {
            data = service.run(operation, session.actor, args);
          }
        }
        return send(response, 200, { data });
      }
      if (request.method === 'GET') {
        const asset = appPaths.has(pathname) ? '/index.html' : pathname;
        if (asset === '/startup-team.jpg' || /^\/(?:features\/)?[a-z0-9-]+\.(?:js|css|html)$/.test(asset)) {
          const body = await readFile(join(root, 'public', asset));
          return send(response, 200, body, contentType[asset.split('.').at(-1)]);
        }
      }
      throw new ApiError('NOT_FOUND', 404, '경로를 찾을 수 없습니다.');
    } catch (error) {
      if (error instanceof ApiError) {
        return send(response, error.status, { error: { code: error.code, message: error.message, details: error.details } });
      }
      if (error.code === 'ENOENT') return send(response, 404, { error: { code: 'NOT_FOUND', message: '경로를 찾을 수 없습니다.' } });
      console.error(error);
      return send(response, 500, { error: { code: 'INTERNAL_ERROR', message: '처리하지 못했습니다. 상태를 다시 확인해주세요.' } });
    }
  });
  if (automatic) {
    let timer;
    server.on('listening', () => {
      services.api.tick();
      timer = setInterval(() => services.api.tick(), Math.min(1000, intervals.collection, intervals.outreach));
      timer.unref();
    });
    server.on('close', () => clearInterval(timer));
  }
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.ORBIS_PORT ?? 4310);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('ORBIS_PORT 설정을 확인해주세요.');
  const intervals = { ...DEFAULT_INTERVALS };
  for (const [name, value] of [['collection', process.env.ORBIS_COLLECT_MINUTES], ['outreach', process.env.ORBIS_OUTREACH_MINUTES]]) {
    if (value === undefined) continue;
    const minutes = Number(value);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) throw new Error('ORBIS 배치 주기를 1~1440분으로 지정해주세요.');
    intervals[name] = minutes * 60_000;
  }
  const server = createServer({ filename: join(root, '.data', 'demo-' + port + '.json'), automatic: true, intervals });
  server.listen(port, '127.0.0.1', () => console.log('ORBIS 데모  http://127.0.0.1:' + port));
}
