import { outreachTool } from './features/outreach-tools.js';
import { feed } from './features/discovery.js';
import { pageShell } from './page-shell.js';
import { createServer as httpServer } from 'node:http';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApiError, requireThat } from './core/errors.js';
import { DEFAULT_INTERVALS } from './core/automation.js';
import { seed } from './core/fixtures.js';
import { createService } from './core/service.js';
import { accessCode, accessHash, PILOT_SESSION_MS, pilotSeed } from './core/pilot.js';
import { resendMailer } from './core/outbox.js';
import { cloudStorage } from './core/cloud-store.js';
import { SCHEMA_VERSION, TAXONOMY_VERSION, NOTICE_VERSION } from '../public/contract.js';

const projectRoot = () => fileURLToPath(new URL('..', import.meta.url));
const contentType = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', ico: 'image/x-icon', svg: 'image/svg+xml',
};
const securityHeaders = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
};
const appPaths = new Set(['/', '/dashboard', '/recommend', '/subscribe', '/candidate', '/company', '/matches', '/jobs', '/pilot']);
const subscriptionVisitor = { id: 'subscription-public', role: 'public' };

function preparePilot(state, pilot) {
  const initial = state ?? pilotSeed();
  if (initial.format !== 1 || !initial.pilot) throw new Error('파일럿 데이터 형식을 확인해주세요.');
  initial.pilot.emailEnabled = Boolean(pilot.emailEnabled ?? pilot.mailer);
  if (pilot.operatorKey) initial.pilot.credentials.ops = { hash: accessHash(pilot.operatorKey), active: true };
  return initial;
}

function dataFile(filename, options, pilot) {
  if (!filename && !pilot) return createService(options);
  function persist(state) {
    if (!filename) return;
    mkdirSync(dirname(filename), { recursive: true, mode: 0o700 });
    const temp = filename + '.' + randomUUID();
    try {
      writeFileSync(temp, JSON.stringify(state, null, 2) + '\n', { mode: 0o600, flag: 'wx', flush: Boolean(pilot) });
      renameSync(temp, filename);
    } finally {
      rmSync(temp, { force: true });
    }
  }
  let initial;
  try {
    initial = filename ? JSON.parse(readFileSync(filename, 'utf8')) : pilotSeed();
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    initial = pilot ? pilotSeed() : seed();
  }
  if (initial?.format !== 1) throw new Error('지원되지 않는 ORBIS 데이터 파일 형식입니다.');
  // Older pilot files already have the scenarios below. Add only the empty registration account.
  if (Boolean(initial.pilot) !== Boolean(pilot)) throw new Error('파일럿과 데모는 서로 다른 데이터 파일을 사용해야 합니다.');
  if (pilot) {
    preparePilot(initial, pilot);
  } else if (!Object.hasOwn(initial.accounts, 'candidate-5')) {
    const fixtures = seed();
    for (const collection of ['accounts', 'profiles', 'contacts']) {
      initial[collection]['candidate-5'] = fixtures[collection]['candidate-5'];
    }
  }
  const service = createService({ ...options, initial, persist });
  persist(initial);
  return service;
}

function lockPilotFile(filename) {
  const lock = filename + '.lock';
  mkdirSync(dirname(filename), { recursive: true, mode: 0o700 });
  try {
    writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw new Error('같은 파일럿 데이터 파일의 잠금이 있습니다. 실행 중인 서버와 잠금 파일을 확인해주세요.');
  }
  process.once('exit', () => rmSync(lock, { force: true }));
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

function createApp({ filename = null, automatic = false, intervals = DEFAULT_INTERVALS, pilot = null,
  transact = null, workerOnly = false, schedulerSecret = null } = {}) {
  if (workerOnly && (!pilot || !transact)) throw new Error('예약 작업 서비스에는 클라우드 파일럿 저장소가 필요합니다.');
  if (pilot && !workerOnly && !accessCode(pilot.operatorKey)) throw new Error('운영자 접속 코드는 64자리 소문자 16진수여야 합니다.');
  if (schedulerSecret !== null && (!pilot || !transact || !accessCode(schedulerSecret))) {
    throw new Error('예약 실행 키는 64자리 소문자 16진수여야 합니다.');
  }
  const services = transact ? {} : { api: dataFile(filename, { automatic, intervals }, pilot),
    ...(pilot ? {} : { mock: createService({ mock: true, intervals }) }) };
  const withPilot = task => transact
    ? transact(state => preparePilot(state, pilot),
      (initial, persist) => task(createService({ initial, persist, automatic, intervals })))
    : task(services.api);
  const sessions = new Map();
  const lifetime = PILOT_SESSION_MS;
  const secure = pilot?.origin.protocol === 'https:';
  const cookieName = secure ? '__Host-orbis' : 'orbis-local';
  const setPilotCookie = (response, token, remaining) => {
    response.setHeader('Set-Cookie', cookieName + '=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + remaining
      + (secure ? '; Secure' : ''));
  };
  function sessionInfo(actor, mode) {
    const token = randomUUID();
    const time = Date.now();
    for (const [key, session] of sessions) {
      if (session.expires <= time) sessions.delete(key);
    }
    sessions.set(token, { actor, mode, expires: time + lifetime });
    return { token, actor, mode, schema_version: SCHEMA_VERSION, taxonomy_version: TAXONOMY_VERSION, notice_version: NOTICE_VERSION };
  }

  async function pilotRequest(operation, args, request, response) {
    if (operation === 'subscription.applyPublic') {
      requireThat(pilot.subscriptionsEnabled !== false, 'NOT_FOUND', 404, '구독 상담 접수가 닫혀 있습니다.');
      delete args.subscriberHash;
      if (args.purpose === 'checkout') {
        requireThat(['test','live'].includes(pilot.billingMode), 'NOT_FOUND', 404, '아직 결제가 열리지 않았습니다.');
        const member = pilot.memberId?.(request.headers.cookie ?? '');
        requireThat(member, 'UNAUTHENTICATED', 401, 'Google 로그인 후 구독해주세요.');
        args.subscriberHash = accessHash('google:' + member);
      }
      return withPilot(service => service.run(operation, subscriptionVisitor, args));
    }
    const cookie = (request.headers.cookie ?? '').split(';').map(value => value.trim()).find(value => value.startsWith(cookieName + '='));
    const token = cookie?.slice(cookieName.length + 1);
    if (operation === 'auth.signIn') {
      requireThat(accessCode(args.code), 'UNAUTHENTICATED', 401, '유효한 접속 코드를 입력해주세요.');
      const authenticated = await withPilot(service => service.signInPilot(args.code, token));
      requireThat(authenticated, 'UNAUTHENTICATED', 401, '유효한 접속 코드를 입력해주세요.');
      setPilotCookie(response, authenticated.token, lifetime / 1000);
      return { actor: authenticated.actor, mode: 'api', schema_version: SCHEMA_VERSION,
        taxonomy_version: TAXONOMY_VERSION, notice_version: NOTICE_VERSION };
    }
    if (operation === 'auth.signOut') {
      if (token) await withPilot(service => service.signOutPilot(token));
      setPilotCookie(response, '', 0);
      return { signed_out: true };
    }
    requireThat(token, 'UNAUTHENTICATED', 401, '파일럿 접속 코드를 입력해주세요.');
    if (['outreach.tools','outreach.suggest','outreach.send'].includes(operation)) {
      return outreachTool(operation,args,token,withPilot,pilot);
    }
    if (operation === 'outreach.create') args.siteOrigin = pilot.origin.origin;
    return withPilot(service => {
      const actor = service.pilotActor(token);
      requireThat(actor, 'UNAUTHENTICATED', 401, '파일럿 접속 코드를 다시 입력해주세요.');
      if (operation === 'auth.me') return { actor, notice_version: NOTICE_VERSION,
        subscriptions_enabled: pilot.subscriptionsEnabled !== false };
      requireThat(operation !== 'subscription.apply',
        'NOT_FOUND', 404, '사용할 수 없는 파일럿 기능입니다.');
      return service.run(operation, actor, args);
    });
  }

  async function sendOneNotice() {
    const lease = await withPilot(service => service.leaseNotification());
    if (!lease) return false;
    if (lease.email) {
      const status = await pilot.mailer({ id: lease.job.id, email: lease.email, ...(lease.job.message && {message: lease.job.message}) });
      await withPilot(service => service.finishNotification(lease.job.id, status));
    }
    return true;
  }

  async function scheduledRequest(request, response) {
    if (request.method === 'GET' && request.url === '/health') return send(response, 200, { ok: true, mode: 'worker' });
    requireThat(request.method === 'POST' && request.url === '/tick', 'NOT_FOUND', 404, '경로를 찾을 수 없습니다.');
    const batch = await withPilot(service => service.tick());
    requireThat(!batch?.failed, 'BATCH_FAILED', 503, '예약 배치 실행에 실패했습니다.');
    if (pilot.mailer) for (let count = 0; count < 4; count += 1) {
      if (!await sendOneNotice()) break;
    }
    return send(response, 200, { ok: true });
  }
  const schedulerAuth = schedulerSecret === null ? null : Buffer.from('Bearer ' + schedulerSecret);
  const handle = async (request, response) => {
    try {
      if (workerOnly) return await scheduledRequest(request, response);
      const host = request.headers.host;
      requireThat(pilot ? host === pilot.origin.host : /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host ?? ''),
        'FORBIDDEN', 403, '설정된 ORBIS 주소로 접속해주세요.');
      if (schedulerAuth && request.url === '/tick') {
        const authorization = Buffer.from(request.headers.authorization ?? '');
        requireThat(authorization.length === schedulerAuth.length && timingSafeEqual(authorization, schedulerAuth),
          'UNAUTHENTICATED', 401, '예약 실행 인증이 필요합니다.');
        return await scheduledRequest(request, response);
      }
      const stop = pilot && request.url.match(/^\/api\/unsubscribe\/([a-f0-9]{64})$/);
      if (stop) {
        const post = request.method === 'POST';
        requireThat(post || request.method === 'GET','INVALID_REQUEST',405,'GET 또는 POST로 요청해 주세요.');
        if (post) {
          let body='';
          for await (const part of request) {
            body += part;
            requireThat(body.length<2048,'INVALID_REQUEST',413,'요청을 확인해주세요.');
          }
          const type=request.headers['content-type'] ?? '';
          const valid=type.startsWith('application/x-www-form-urlencoded') && new URLSearchParams(body).get('List-Unsubscribe')==='One-Click'
            || type.startsWith('multipart/form-data;') && /name="List-Unsubscribe"\r\n\r\nOne-Click\r\n/.test(body);
          requireThat(valid,'INVALID_REQUEST',400,'수신 거부 버튼을 눌러주세요.');
          await withPilot(service=>service.unsubscribe(stop[1]));
        }
        response.writeHead(200,{...securityHeaders,'Content-Type':contentType.html,
          'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'"});
        return response.end('<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ORBIS 공고 안내</title><main><h1>ORBIS 공고 안내</h1>'
          +(post?'수신 거부 요청을 처리했습니다.':'<form method="post"><button name="List-Unsubscribe" value="One-Click">공고 안내 수신 거부</button></form>')+'</main></html>');
      }
      const origin = request.headers.origin;
      const siteOrigin = pilot?.origin.origin ?? 'http://' + host;
      requireThat(origin ? origin === siteOrigin : !pilot || request.method !== 'POST',
        'FORBIDDEN', 403, '같은 주소에서만 요청할 수 있습니다.');
      const { pathname } = new URL(request.url, 'http://' + host);
      if (request.method === 'GET' && pathname === '/health') {
        return send(response, 200, { ok: true, mode: pilot ? 'pilot' : 'local_demo', schema_version: SCHEMA_VERSION,
          subscriptions_enabled: pilot?.subscriptionsEnabled !== false });
      }
      if (request.method === 'GET' && pathname === '/api/billing.plan') return send(response,200,{data:null});
      const route = pathname.match(/^\/(api|mock)\/([A-Za-z]+\.[A-Za-z]+)$/);
      if (route) {
        requireThat(request.method === 'POST', 'INVALID_REQUEST', 405, 'POST로 요청해주세요.');
        const [, mode, operation] = route;
        requireThat(!pilot || (mode === 'api' && !operation.startsWith('demo.')), 'NOT_FOUND', 404, '지원하지 않는 작업입니다.');
        const service = services[mode];
        const args = await input(request);
        if (mode === 'api' && ['discovery.feed','discovery.match','discovery.status'].includes(operation)) {
          const action = operation.split('.')[1];
          const cookie = request.headers.cookie ?? '';
          const member = pilot?.memberId?.(cookie);
          if (action==='feed' && !args.code && (!member || !['live','test'].includes(pilot.billingMode))) return send(response,200,{data:feed(Date.now())});
          const name = secure ? '__Host-orbis-visitor' : 'orbis-visitor';
          let visitor = cookie.split(';').map(c=>c.trim()).find(c=>c.startsWith(name+'='))?.slice(name.length+1);
          if (!member && action !== 'feed' && !/^[a-f0-9-]{36}$/.test(visitor ?? '')) {
            requireThat(action !== 'match','COOKIE_REQUIRED',401,'쿠키를 허용하고 페이지를 새로고침해 주세요.');
            visitor = randomUUID();
            response.setHeader('Set-Cookie', name+'='+visitor+'; Path=/; HttpOnly; Max-Age=31536000; SameSite=Lax'+(secure?'; Secure':''));
          }
          const identity = member ? 'google:'+member : 'browser:'+visitor;
          const data = await withPilot(s=>s.discover(action,args,identity,pilot?.billingMode));
          return send(response,200,{data});
        }
        if (pilot) return send(response, 200, { data: await pilotRequest(operation, args, request, response) });
        let data;
        if (operation === 'subscription.applyPublic') {
          data = service.run(operation, subscriptionVisitor, args);
        } else if (operation === 'demo.accounts') {
          data = service.accounts();
        } else if (operation === 'demo.signIn') {
          const actor = service.actor(args.account_id);
          requireThat(actor, 'NOT_FOUND', 404, '합성 계정을 찾을 수 없습니다.');
          data = sessionInfo(actor, mode);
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
        if (asset === '/index.html') {
          const html = await readFile(join(projectRoot(), 'public', asset), 'utf8');
          return send(response, 200, pageShell(html, pathname, {
            pilot: Boolean(pilot), subscriptions: pilot?.subscriptionsEnabled !== false,
            hasSession: (request.headers.cookie ?? '').split(';').some(c => c.trim().startsWith(cookieName + '=')),
          }), contentType.html);
        }
        if (asset === '/eclipse.jpg' || /^\/vendor\/(?:three|pdf(-worker)?)\.js$/.test(asset) || asset === '/orbit.svg' || asset === '/letter.svg' || /^\/companies\/[a-z]+\.(png|ico|svg|webp)$/.test(asset)
          || asset === '/startup-team.jpg' || /^\/(?:features\/)?[a-z0-9-]+\.(?:js|css|html)$/.test(asset)) {
          const body = await readFile(join(projectRoot(), 'public', asset));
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
  };
  let sending = false;
  async function poll() {
    services.api.tick();
    if (!pilot?.mailer || sending) return;
    sending = true;
    try {
      await sendOneNotice();
    } catch (error) {
      console.error('ORBIS notification', error.code ?? error.name);
    } finally {
      sending = false;
    }
  }
  return { handle, poll: automatic && !transact ? poll : null, intervals };
}

export function createRequestHandler(options) {
  return createApp(options).handle;
}

export function createServer(options) {
  const { handle, poll, intervals } = createApp(options);
  const server = httpServer(handle);
  if (poll) {
    let timer;
    server.on('listening', () => {
      void poll();
      timer = setInterval(poll, Math.min(1000, intervals.collection, intervals.outreach));
      timer.unref();
    });
    server.on('close', () => clearInterval(timer));
  }
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? process.env.ORBIS_PORT ?? 4310);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('ORBIS_PORT 설정을 확인해주세요.');
  const intervals = { ...DEFAULT_INTERVALS };
  for (const [name, value] of [['collection', process.env.ORBIS_COLLECT_MINUTES], ['outreach', process.env.ORBIS_OUTREACH_MINUTES]]) {
    if (value === undefined) continue;
    const minutes = Number(value);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) throw new Error('ORBIS 배치 주기를 1~1440분으로 지정해주세요.');
    intervals[name] = minutes * 60_000;
  }
  let pilot;
  let transact;
  const workerOnly = process.env.ORBIS_CLOUD_ROLE === 'worker';
  const bucket = process.env.ORBIS_PILOT_BUCKET;
  if (bucket && process.env.ORBIS_MODE !== 'pilot') throw new Error('클라우드 저장소에는 파일럿 모드가 필요합니다.');
  let filename = join(projectRoot(), '.data', 'demo-' + port + '.json');
  if (process.env.ORBIS_MODE === 'pilot') {
    const origin = new URL(process.env.ORBIS_PILOT_ORIGIN);
    const local = origin.protocol === 'http:' && origin.hostname === '127.0.0.1' && Number(origin.port) === port;
    if (!(local || origin.protocol === 'https:') || origin.href !== origin.origin + '/') {
      throw new Error('ORBIS_PILOT_ORIGIN은 HTTPS 사이트 주소 또는 실제 루프백 주소여야 합니다.');
    }
    filename = process.env.ORBIS_PILOT_DATA_FILE;
    if (bucket) {
      if (local || filename) throw new Error('클라우드 파일럿은 HTTPS 주소와 단일 영구 저장소를 사용합니다.');
      transact = cloudStorage(bucket);
    } else if (!filename || !isAbsolute(filename)) {
      throw new Error('ORBIS_PILOT_DATA_FILE에 영구 저장소의 절대 경로를 지정해주세요.');
    }
    const key = process.env.ORBIS_RESEND_API_KEY;
    const from = process.env.ORBIS_MAIL_FROM;
    if (Boolean(key) !== Boolean(from) || (key && local)) throw new Error('이메일 발송은 HTTPS 주소와 발송 키·발신자가 필요합니다.');
    pilot = { origin, operatorKey: process.env.ORBIS_OPERATOR_KEY,
      emailEnabled: Boolean(key) || process.env.ORBIS_MAIL_ENABLED === '1',
      mailer: key && resendMailer({ key, from, origin: origin.origin }) };
  } else if (process.env.ORBIS_MODE && process.env.ORBIS_MODE !== 'demo') {
    throw new Error('ORBIS_MODE는 pilot 또는 demo로 지정해주세요.');
  }
  if (pilot && !transact) lockPilotFile(filename);
  const server = createServer({ filename, pilot, automatic: true, intervals, transact, workerOnly });
  if (pilot) {
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close(() => process.exit(0)));
  }
  server.listen(port, transact ? '0.0.0.0' : '127.0.0.1',
    () => console.log('ORBIS ' + (pilot ? '파일럿 ' + pilot.origin.origin : '데모 http://127.0.0.1:' + port)));
}
