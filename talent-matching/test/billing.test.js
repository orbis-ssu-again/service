import assert from 'node:assert/strict';
import { accessHash } from '../src/core/pilot.js';
import { discover } from '../src/features/discovery.js';
import { randomUUID, createCipheriv, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { versionedTransactions } from '../src/core/cloud-store.js';
import { ApiError } from '../src/core/errors.js';
import { billingRequest } from '../src/features/billing/runtime.js';
import { createBillingService } from '../src/features/billing/service.js';

const amount = 999;
const plan = { mode: 'test', amount, termsUrl: 'https://pilot.example.test/terms' };
const auth_key = 'synthetic-auth-key';
const encryptionKey = 'a'.repeat(64);
const billingKey = 'mock-toss-billing-key';
const origin = 'https://pilot.example.test';

function backend(initialTime = Date.parse('2026-01-31T02:00:00Z')) {
  let time = initialTime;
  const input = { application_id: randomUUID(), management_code: 'b'.repeat(64), amount, agreed: true, terms_url: plan.termsUrl };
  let state = { pilot: {}, automation: { applications: {
    [input.application_id]: { audience: 'candidate', purpose: 'checkout', received_at: new Date(time).toISOString() },
  } } };
  let generation = 1;
  const load = async () => ({ state: structuredClone(state), generation: String(generation) });
  const save = async (next, expected) => {
    if (String(generation) !== expected) return false;
    state = structuredClone(next);
    generation += 1;
    return true;
  };
  const transact = versionedTransactions({ load, save, wait: async () => {} });
  const payments = new Map();
  const calls = [];
  let uncertain = true;
  const provider = {
    async issue(key, customerKey, idempotency) {
      assert.equal(key, auth_key);
      assert.match(idempotency, /^issue-/);
      calls.push('issue');
      return { customerKey, billingKey };
    },
    async findOrder(id) { return payments.get(id) ?? null; },
    async charge(key, order) {
      assert.equal(key, billingKey);
      calls.push(order.id);
      const payment = { orderId: order.id, totalAmount: order.amount, status: 'DONE',
        approvedAt: new Date(time).toISOString(), paymentKey: randomUUID() };
      payments.set(order.id, payment);
      if (uncertain) { uncertain = false; throw new ApiError('BILLING_UNAVAILABLE', 503, 'Timeout'); }
      return payment;
    },
  };
  return {
    input, calls, payments, load, save,
    now(value) { if (value) time = Date.parse(value); return time; },
    service: createBillingService({ transact, provider, plan, encryptionKey, clock: () => time }),
  };
}

test('카드 인증 이후 결제 결과를 확인하고 월말 갱신과 해지를 처리한다', async () => {
  const { service, input, calls, payments, load, now } = backend();
  await assert.rejects(service.start({ ...input, amount: 100 }), { code: 'VALIDATION_REQUIRED' });
  const start = await service.start(input);
  assert.equal((await service.start(input)).customer_key, start.customer_key);
  await assert.rejects(service.status({ ...input, management_code: 'c'.repeat(64) }), { status: 404 });
  await assert.rejects(service.confirm({ ...input, auth_key, customer_key: randomUUID() }), { status: 409 });
  const first = await service.confirm({ ...input, auth_key, customer_key: start.customer_key });
  assert.equal(first.status, 'awaiting_payment');
  assert.equal(calls.length, 2);
  assert.doesNotMatch(JSON.stringify(await load()), new RegExp(billingKey + '|' + input.management_code + '|' + auth_key));

  now('2026-01-31T02:04:00Z');
  await Promise.all([service.renew(), service.renew()]);
  const recovered = await service.status(input);
  assert.equal(recovered.status, 'active');
  assert.equal(calls.length, 2);
  assert.equal(recovered.next_charge_at, Date.parse('2026-02-27T15:00:00Z'));
  assert.equal(recovered.payments.length, 1);
  assert.equal(recovered.payments[0].paymentKey, undefined);

  now('2026-02-27T15:05:00Z');
  await Promise.all([service.renew(), service.renew()]);
  const renewed = await service.status(input);
  assert.equal(payments.size, 2);
  assert.equal(calls.length, 3);
  assert.equal(renewed.next_charge_at, Date.parse('2026-03-30T15:00:00Z'));
  assert.equal((await service.cancel(input)).paid_until, renewed.paid_until);
  now('2026-03-30T15:10:00Z');
  await service.renew();
  const cancelled = await service.status(input);
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.next_charge_at, null);
  assert.equal(payments.size, 2);
});

test('Worker 결제 API는 환경을 분리하고 카드 번호와 결제 시크릿을 공개하지 않는다', async () => {
  const env = {
    ORBIS_PILOT_ORIGIN: origin, ORBIS_BILLING_MODE: 'test', ORBIS_BILLING_AMOUNT_KRW: String(amount),
    ORBIS_BILLING_TERMS_URL: plan.termsUrl, ORBIS_TOSS_CLIENT_KEY: 'test_ck_synthetic',
    ORBIS_TOSS_SECRET_KEY: 'test_sk_synthetic', ORBIS_BILLING_ENCRYPTION_KEY: encryptionKey,
  };
  const planRequest = new Request(origin + '/api/billing.plan');
  const planResponse = await billingRequest(planRequest, env, 'plan');
  assert.deepEqual((await planResponse.json()).data, { ...plan, clientKey: 'test_ck_synthetic' });
  assert.equal(planResponse.headers.get('Cache-Control'), 'no-store');
  assert.equal((await billingRequest(planRequest, { ...env, ORBIS_BILLING_MODE: 'off' }, 'plan')).status, 200);
  assert.equal((await billingRequest(planRequest, { ...env, ORBIS_TOSS_SECRET_KEY: 'live_sk_synthetic' }, 'plan')).status, 503);
  const crossOrigin = new Request(origin + '/api/billing.start', {
    method: 'POST', headers: { Origin: 'https://other.example.test', 'Content-Type': 'application/json' }, body: '{}',
  });
  assert.equal((await billingRequest(crossOrigin, env, 'start')).status, 403);
});

test('Worker가 동일 출처의 카드 인증을 테스트 결제사 및 Supabase에 연결한다', async () => {
  const { input, load, save } = backend(Date.now());
  const env = {
    ORBIS_PILOT_ORIGIN: origin, ORBIS_BILLING_MODE: 'test', ORBIS_BILLING_AMOUNT_KRW: String(amount),
    ORBIS_BILLING_TERMS_URL: plan.termsUrl, ORBIS_TOSS_CLIENT_KEY: 'test_ck_synthetic',
    ORBIS_TOSS_SECRET_KEY: 'test_sk_synthetic', ORBIS_BILLING_ENCRYPTION_KEY: encryptionKey,
    SUPABASE_URL: 'https://database.example.test', SUPABASE_SECRET_KEY: 'sb_secret_synthetic',
  };
  env.ORBIS_MEMBER_SESSION_KEY = 'e'.repeat(64);
  env.ORBIS_GOOGLE_CLIENT_ID = '123-test.apps.googleusercontent.com';
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm',Buffer.from(env.ORBIS_MEMBER_SESSION_KEY,'hex'),iv);
  cipher.setAAD(Buffer.from(env.ORBIS_GOOGLE_CLIENT_ID));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify({sub:'test-member',until:Date.now()+60000})),cipher.final()]);
  const cookie = '__Host-orbis-member='+Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString('base64url');
  const snapshot = await load();
  snapshot.state.automation.applications[input.application_id].subscriberHash = accessHash('google:test-member');
  await save(snapshot.state,snapshot.generation);
  const requests = [];
  const mock = async (url, options) => {
    const path = new URL(url);
    const body = options.body && JSON.parse(options.body);
    requests.push(path.pathname);
    if (path.origin === env.SUPABASE_URL) {
      assert.equal(options.headers.apikey, env.SUPABASE_SECRET_KEY);
      if (path.pathname.endsWith('/orbis_read_state')) return Response.json(await load());
      assert.match(path.pathname, /\/orbis_commit_state$/);
      return Response.json(await save(body.snapshot, body.expected_generation));
    }
    assert.equal(path.origin, 'https://api.tosspayments.com');
    assert.equal(options.headers.Authorization, 'Basic ' + Buffer.from(env.ORBIS_TOSS_SECRET_KEY + ':').toString('base64'));
    assert.ok(options.headers['Idempotency-Key']);
    if (path.pathname.endsWith('/authorizations/issue')) {
      assert.equal(body.authKey, auth_key);
      return Response.json({ customerKey: body.customerKey, billingKey });
    }
    assert.equal(path.pathname, '/v1/billing/' + billingKey);
    assert.equal(body.amount, amount);
    assert.equal(options.headers['Idempotency-Key'], body.orderId);
    return Response.json({
      orderId: body.orderId, totalAmount: amount, status: 'DONE', approvedAt: new Date().toISOString(),
      paymentKey: 'provider-id', receipt: { url: 'https://dashboard.tosspayments.com/sales-slip?receipt=synthetic' },
    });
  };
  async function call(operation, data) {
    const response = await billingRequest(new Request(origin + '/api/billing.' + operation, {
      method: 'POST', headers: { cookie, Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    }), env, operation, mock);
    assert.equal(response.status, 200);
    return (await response.json()).data;
  }
  const starting = await call('start', input);
  const paid = await call('confirm', { ...input, auth_key, customer_key: starting.customer_key });
  assert.equal(paid.status, 'active');
  assert.match(paid.payments[0].receipt_url, /^https:\/\/dashboard\.tosspayments\.com\//);
  assert.equal((await call('mine', {})).customer_key,starting.customer_key);
  const {state} = await load();
  const status = id => discover(state,()=>{},'status',{code:input.application_id+'.'+input.management_code},id,'test',Date.now()).paid;
  assert.equal(status('google:test-member'),true);
  assert.equal(status('google:another'),false);
  assert.equal(status('browser:anonymous'),false);
  assert.equal((await call('cancel', {customer_key:starting.customer_key})).status, 'cancelled');
  assert.equal(requests.filter(path => path === '/v1/billing/' + billingKey).length, 1);
});

test('알림 신청 정보나 다른 계정의 신청으로는 카드를 등록할 수 없다', async()=>{
  const {input,load,save,service,calls}=backend();
  for (const fields of [{purpose:'launch'}, {purpose:'checkout',subscriberHash:accessHash('google:another')}]) {
    const {state,generation}=await load();
    Object.assign(state.automation.applications[input.application_id],fields);
    await save(state,generation);
    await assert.rejects(service.start(input),{status:404});
  }
  assert.deepEqual(calls,[]);
});
