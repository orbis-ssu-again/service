import { createRequestHandler } from '../src/server.js';
import { supabaseStorage } from '../src/core/supabase-store.js';
import { resendMailer } from '../src/core/outbox.js';

export function createVercelHandler(env = process.env, request = fetch) {
  const origin = new URL(env.ORBIS_PILOT_ORIGIN ?? 'https://' + env.VERCEL_PROJECT_PRODUCTION_URL);
  if (origin.protocol !== 'https:' || origin.href !== origin.origin + '/' || origin.hostname === 'undefined') {
    throw new Error('ORBIS_PILOT_ORIGIN에 파일럿 HTTPS 기본 주소를 지정해주세요.');
  }
  const key = env.ORBIS_RESEND_API_KEY;
  const from = env.ORBIS_MAIL_FROM;
  if (Boolean(key) !== Boolean(from)) throw new Error('이메일 발송 키와 발신 주소를 함께 지정해주세요.');
  const pilot = {
    origin, operatorKey: env.ORBIS_OPERATOR_KEY, subscriptionsEnabled: env.ORBIS_SUBSCRIPTIONS_ENABLED === '1',
    mailer: key ? resendMailer({ key, from, origin: origin.origin, request }) : null,
  };
  const handle = createRequestHandler({
    pilot, automatic: true, schedulerSecret: env.ORBIS_SCHEDULER_SECRET ?? '',
    transact: supabaseStorage(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY ?? env.SUPABASE_SERVICE_ROLE_KEY, request),
  });
  return (req, res) => {
    const url = new URL(req.url, 'https://route.invalid');
    let route = url.pathname;
    if (route === '/api/runtime') {
      const operation = url.searchParams.get('orbis_route') ?? '';
      route = operation === 'health' ? '/health' : operation === 'tick' ? '/tick'
        : /^[A-Za-z]+\.[A-Za-z]+$/.test(operation) ? '/api/' + operation : '/not-found';
    }
    if (route === '/api/batch-tick') route = '/tick';
    req.url = route;
    return handle(req, res);
  };
}

let handler;
export default function (req, res) {
  if (!handler) {
    try {
      handler = createVercelHandler();
    } catch {
      res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ error: { code: 'CONFIGURATION_REQUIRED', message: 'ORBIS 배포 환경 변수를 확인해주세요.' } }));
      return;
    }
  }
  return handler(req, res);
}
