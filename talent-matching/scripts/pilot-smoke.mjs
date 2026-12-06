import assert from 'node:assert/strict';

const origin = new URL(process.env.ORBIS_PILOT_ORIGIN);
assert.equal(origin.protocol, 'https:');
assert.equal(origin.href, origin.origin + '/');

async function call(path, body, cookie) {
  const response = await fetch(origin.origin + path, {
    redirect: 'error', signal: AbortSignal.timeout(15000),
    ...(body && { method: 'POST', body: JSON.stringify(body) }),
    headers: {
      ...(body && { Origin: origin.origin, 'Content-Type': 'application/json' }),
      ...(cookie && { Cookie: cookie }),
    },
  });
  return { status: response.status, data: await response.json(), cookie: response.headers.get('Set-Cookie') };
}

const health = await call('/health');
assert.equal(health.status, 200);
assert.equal(health.data.mode, 'pilot');
const landing = await fetch(origin.origin + '/pilot', { redirect: 'error', signal: AbortSignal.timeout(15000) });
assert.equal(landing.status, 200);
assert.match(landing.headers.get('Content-Type') ?? '', /^text\/html\b/);
assert.match(await landing.text(), /ORBIS/);
assert.equal((await call('/api/auth.me', {})).status, 401);
assert.equal((await call('/api/batch-tick', {})).status, 401);
console.log('HTTPS · 파일럿 모드 · 참가자 API와 예약 API 인증 확인');

const code = process.env.ORBIS_OPERATOR_KEY;
if (code) {
  const signIn = await call('/api/auth.signIn', { code });
  assert.equal(signIn.status, 200);
  assert.match(signIn.cookie ?? '', /^__Host-orbis=.*HttpOnly.*Secure/);
  const cookie = signIn.cookie.split(';')[0];
  try {
    const session = await call('/api/auth.me', {}, cookie);
    assert.equal(session.status, 200);
    assert.equal(session.data.data.actor.role, 'operator');
    assert.equal((await call('/api/pilot.accounts', {}, cookie)).status, 200);
    console.log('Supabase 운영자 세션 저장 및 계정 읽기 확인');
  } finally {
    assert.equal((await call('/api/auth.signOut', {}, cookie)).status, 200);
  }
}
