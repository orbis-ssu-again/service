import { readMember } from './features/google-auth.js';
import { createRequestHandler } from './server.js';
import { supabaseStorage } from './core/supabase-store.js';
import { resendMailer } from './core/outbox.js';

export const configurationError = {
  error: { code: 'CONFIGURATION_REQUIRED', message: 'ORBIS 배포 환경 변수를 확인해주세요.' },
};

export function createSupabasePilotHandler(env, request = fetch) {
  const origin = new URL(env.ORBIS_PILOT_ORIGIN);
  if (origin.protocol !== 'https:' || origin.href !== origin.origin + '/') {
    throw new Error('ORBIS_PILOT_ORIGIN에 파일럿 HTTPS 기본 주소를 지정해주세요.');
  }
  const key = env.ORBIS_RESEND_API_KEY;
  const from = env.ORBIS_MAIL_FROM;
  if (Boolean(key) !== Boolean(from)) throw new Error('이메일 발송 키와 발신 주소를 함께 지정해주세요.');
  const pilot = {
    memberId: cookie => readMember(new Request(origin, {headers:{cookie}}), env)?.sub,
    request, googleClientId:env.ORBIS_GOOGLE_CLIENT_ID, copyKey:env.OPENAI_API_KEY,
    billingMode: env.ORBIS_BILLING_MODE,
    origin, operatorKey: env.ORBIS_OPERATOR_KEY, subscriptionsEnabled: env.ORBIS_SUBSCRIPTIONS_ENABLED === '1',
    mailer: key ? resendMailer({ key, from, origin: origin.origin, request }) : null,
  };
  return createRequestHandler({
    pilot, automatic: true, schedulerSecret: env.ORBIS_SCHEDULER_SECRET ?? '',
    transact: supabaseStorage(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY ?? env.SUPABASE_SERVICE_ROLE_KEY, request),
  });
}
