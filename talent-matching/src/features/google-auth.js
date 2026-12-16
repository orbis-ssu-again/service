import { createCipheriv, createDecipheriv, createPublicKey, randomBytes, verify } from 'node:crypto';
import { ApiError, requireThat } from '../core/errors.js';

const jwksURL = 'https://www.googleapis.com/oauth2/v3/certs';
const sessionName = '__Host-orbis-member';
const challengeName = '__Host-orbis-google';
const lifetime = 7 * 86400;
const nonceLifetime = 600;
const read = (request, name) => (request.headers.get('cookie') ?? '').split(';')
  .map(item => item.trim()).find(item => item.startsWith(name + '='))?.slice(name.length + 1);
const cookie = (name, value, seconds) =>
  name + '=' + value + '; Path=/; Max-Age=' + seconds + '; Secure; HttpOnly; SameSite=Lax';

export function googleEnabled(env) {
  return /^[0-9]+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(env.ORBIS_GOOGLE_CLIENT_ID ?? '')
    && /^[a-f0-9]{64}$/.test(env.ORBIS_MEMBER_SESSION_KEY ?? '');
}

// Separate encrypted cookie. This identity cannot claim a pilot role or authorize a payment.
function seal(env, data) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(env.ORBIS_MEMBER_SESSION_KEY, 'hex'), iv);
  cipher.setAAD(Buffer.from(env.ORBIS_GOOGLE_CLIENT_ID));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(data)), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url');
}

export function readMember(request, env, now = Date.now()) {
  const value = read(request, sessionName);
  if (!value || !googleEnabled(env) || value.length > 3800) return null;
  try {
    const bytes = Buffer.from(value, 'base64url');
    const cipher = createDecipheriv('aes-256-gcm', Buffer.from(env.ORBIS_MEMBER_SESSION_KEY, 'hex'), bytes.subarray(0, 12));
    cipher.setAAD(Buffer.from(env.ORBIS_GOOGLE_CLIENT_ID));
    cipher.setAuthTag(bytes.subarray(12, 28));
    const data = JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString());
    return data.until > now ? data : null;
  } catch {
    return null;
  }
}

const invalid = () => new ApiError('INVALID_IDENTITY', 401, 'Google 로그인 확인 시간이 지났거나 인증에 실패했습니다. 다시 시도해 주세요.');

export function googleHandler(getKeys = fetch) {
  let cache;
  async function validate(token, nonce, clientId) {
    if (!nonce || typeof token !== 'string' || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) throw invalid();
    const [head, payload, sig] = token.split('.');
    let header, claims;
    try {
      header = JSON.parse(Buffer.from(head, 'base64url').toString());
      claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
    } catch { throw invalid(); }
    if (header?.alg !== 'RS256' || typeof header.kid !== 'string' || header.crit || claims?.nonce !== nonce) throw invalid();

    const now = Date.now();
    if (!cache || cache.until <= now) {
      const res = await getKeys(jwksURL, { redirect: 'error', signal: AbortSignal.timeout(6000) });
      if (!res.ok) throw new Error('Google keys unavailable');
      const ttl = Number(res.headers.get('cache-control')?.match(/max-age=(\d+)/i)?.[1] ?? 60);
      const { keys } = await res.json();
      if (!Array.isArray(keys) || !keys.length) throw new Error('Missing signing keys');
      cache = { keys, until: now + Math.min(ttl, 86400) * 1000 };
    }
    const jwk = cache.keys.find(k => k.kid === header.kid && k.kty === 'RSA' && k.alg === 'RS256' && k.use === 'sig');
    const seconds = Math.floor(now / 1000);
    if (!jwk || !verify('RSA-SHA256', Buffer.from(head + '.' + payload),
      createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(sig, 'base64url'))
      || !['accounts.google.com', 'https://accounts.google.com'].includes(claims.iss)
      || claims.aud !== clientId || (claims.azp && claims.azp !== clientId)
      || !Number.isInteger(claims.exp) || claims.exp <= seconds
      || !Number.isInteger(claims.iat) || claims.iat > seconds + 60 || claims.iat < seconds - nonceLifetime
      || (claims.nbf !== undefined && (!Number.isInteger(claims.nbf) || claims.nbf > seconds))
      || typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 255
      || claims.email_verified !== true || typeof claims.email !== 'string' || !claims.email || claims.email.length > 254) {
      throw invalid();
    }
    return { sub: claims.sub, email: claims.email, name: typeof claims.name === 'string' ? claims.name.slice(0,80) : '',
      until: now + lifetime * 1000 };
  }

  return async function handle(request, env, operation) {
    const headers = new Headers({ 'Cache-Control':'private, no-store', 'X-Content-Type-Options':'nosniff' });
    const ok = data => Response.json({ data }, { headers });
    try {
      const origin = new URL(request.url).origin;
      requireThat(googleEnabled(env) && origin === env.ORBIS_PILOT_ORIGIN, 'UNAVAILABLE', 404, 'Google 로그인을 사용할 수 없습니다.');
      if (operation === 'me' && request.method === 'GET') {
        const member = readMember(request, env);
        return ok(member ? { name:member.name, email:member.email } : null);
      }
      requireThat(request.method === 'POST' && request.headers.get('Origin') === origin &&
        request.headers.get('content-type')?.split(';')[0] === 'application/json', 'FORBIDDEN', 403, 'ORBIS에서 다시 시도해 주세요.');
      if (operation === 'logout') {
        headers.append('Set-Cookie', cookie(sessionName, '', 0));
        headers.append('Set-Cookie', cookie(challengeName, '', 0));
        return ok({ signedOut:true });
      }
      if (operation === 'start') {
        const nonce = randomBytes(32).toString('base64url');
        headers.append('Set-Cookie', cookie(challengeName, nonce, nonceLifetime));
        return ok({ clientId: env.ORBIS_GOOGLE_CLIENT_ID, nonce });
      }
      requireThat(operation === 'verify', 'NOT_FOUND', 404, '잘못된 로그인 경로입니다.');
      const nonce = read(request, challengeName);
      headers.append('Set-Cookie', cookie(challengeName, '', 0));
      if (!nonce || !request.body) throw invalid();
      const chunks = [];
      let size = 0;
      for await (const chunk of request.body) {
        size += chunk.length;
        if (size > 8192) throw invalid();
        chunks.push(chunk);
      }
      let token;
      try { token = JSON.parse(Buffer.concat(chunks).toString()).credential; } catch { throw invalid(); }
      const member = await validate(token, nonce, env.ORBIS_GOOGLE_CLIENT_ID);
      headers.append('Set-Cookie', cookie(sessionName, seal(env, member), lifetime));
      return ok({ signedIn:true });
    } catch (error) {
      const info = error instanceof ApiError ? error : new ApiError('UNAVAILABLE', 503, 'Google 인증 서버에 연결할 수 없습니다.');
      return Response.json({ error:{ code:info.code, message:info.message } }, { status:info.status, headers });
    }
  };
}
