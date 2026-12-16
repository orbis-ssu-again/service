import { readMember } from '../google-auth.js';
import { accessHash } from '../../core/pilot.js';
import { monthlyKRW } from '../../../public/features/pricing.js';
import { ApiError, requireThat } from '../../core/errors.js';
import { supabaseStorage } from '../../core/supabase-store.js';
import { createBillingService } from './service.js';
import { tossGateway } from './toss.js';

const postOperations = new Set(['start', 'confirm', 'mine', 'status', 'cancel']);
const responseHeaders = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };

function publicPlan(env) {
  const mode = env.ORBIS_BILLING_MODE;
  if (!mode || mode === 'off') return null;
  const amount = Number(env.ORBIS_BILLING_AMOUNT_KRW ?? monthlyKRW);
  const termsUrl = new URL(env.ORBIS_BILLING_TERMS_URL);
  const keyPrefix = mode === 'live' ? 'live' : 'test';
  if (!['test', 'live'].includes(mode) || amount !== monthlyKRW
    || termsUrl.protocol !== 'https:' || termsUrl.username || termsUrl.password
    || !new RegExp('^' + keyPrefix + '_ck_[A-Za-z0-9_-]+$').test(env.ORBIS_TOSS_CLIENT_KEY ?? '')
    || !new RegExp('^' + keyPrefix + '_sk_[A-Za-z0-9_-]+$').test(env.ORBIS_TOSS_SECRET_KEY ?? '')
    || !/^[a-f0-9]{64}$/.test(env.ORBIS_BILLING_ENCRYPTION_KEY ?? '')) {
    throw new Error('ORBIS 빌링 설정을 확인해주세요.');
  }
  return { mode, amount, termsUrl: termsUrl.href, clientKey: env.ORBIS_TOSS_CLIENT_KEY };
}

async function readBody(request) {
  requireThat(request.headers.get('Content-Type')?.split(';')[0] === 'application/json',
    'INVALID_REQUEST', 415, 'application/json이 필요합니다.');
  const reader = request.body?.getReader();
  requireThat(reader, 'INVALID_REQUEST', 400, 'JSON 요청이 필요합니다.');
  const decoder = new TextDecoder();
  let data = '';
  let bytes = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value.length;
    if (bytes > 8192) {
      await reader.cancel();
      throw new ApiError('INVALID_REQUEST', 413, '요청 크기가 제한을 초과했습니다.');
    }
    data += decoder.decode(value, { stream: true });
  }
  try {
    const body = JSON.parse(data + decoder.decode());
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw new ApiError('INVALID_REQUEST', 400, 'JSON 객체가 필요합니다.');
  }
}

function serviceFrom(env, plan, request, owner = null) {
  return createBillingService({
    plan, owner, encryptionKey: env.ORBIS_BILLING_ENCRYPTION_KEY, provider: tossGateway(env.ORBIS_TOSS_SECRET_KEY, request),
    transact: supabaseStorage(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY ?? env.SUPABASE_SERVICE_ROLE_KEY, request),
  });
}

export async function billingRequest(incoming, env, operation, request = fetch) {
  try {
    const plan = publicPlan(env);
    const url = new URL(incoming.url);
    requireThat(url.origin === new URL(env.ORBIS_PILOT_ORIGIN).origin, 'FORBIDDEN', 403, '설정된 ORBIS 주소로 접속해주세요.');
    if (operation === 'plan' && incoming.method === 'GET') return Response.json({ data: plan }, { headers: responseHeaders });
    requireThat(plan && postOperations.has(operation), 'NOT_FOUND', 404, '이 환경에서 결제를 사용할 수 없습니다.');
    requireThat(incoming.method === 'POST' && incoming.headers.get('Origin') === url.origin,
      'FORBIDDEN', 403, '같은 주소에서만 결제를 요청할 수 있습니다.');
    const args = await readBody(incoming);
    const member = readMember(incoming,env);
    requireThat(member, 'UNAUTHENTICATED',401,'Google 계정으로 로그인해주세요.');
    const billing = serviceFrom(env, plan, request, accessHash('google:' + member.sub));
    return Response.json({ data: await billing[operation](args) }, { headers: responseHeaders });
  } catch (error) {
    const info = error instanceof ApiError ? error : new ApiError('BILLING_UNAVAILABLE', 503, '결제 연결을 확인해주세요.');
    return Response.json({ error: { code: info.code, message: info.message } }, { status: info.status, headers: responseHeaders });
  }
}

export async function renewSubscriptions(env) {
  const plan = publicPlan(env);
  if (plan) await serviceFrom(env, plan, fetch).renew();
}
