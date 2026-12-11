import { ApiError } from '../../core/errors.js';

const gateway = 'https://api.tosspayments.com';
const definitiveDeclines = new Set([
  'REJECT_CARD_COMPANY', 'REJECT_CARD_PAYMENT', 'EXCEED_MAX_DAILY_PAYMENT_COUNT',
  'EXCEED_MAX_PAYMENT_AMOUNT', 'INSUFFICIENT_BALANCE', 'EXPIRED_CARD', 'INVALID_CARD_EXPIRATION',
]);

export function tossGateway(secret, request = fetch) {
  const authorization = 'Basic ' + Buffer.from(secret + ':').toString('base64');
  async function call(path, { payload, idempotency, allowMissing = false } = {}) {
    let result;
    let response;
    try {
      response = await request(gateway + path, {
        method: payload ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(70000),
        headers: { Authorization: authorization, 'Content-Type': 'application/json',
          ...(idempotency && { 'Idempotency-Key': idempotency }) },
        ...(payload && { body: JSON.stringify(payload) }),
      });
      result = await response.json();
    } catch {
      throw new ApiError('BILLING_UNAVAILABLE', 503, '결제사 응답을 확인 중입니다. 잠시 후 구독 상태를 확인해주세요.');
    }
    if (response.ok) return result;
    if (allowMissing && response.status === 404 && result.code === 'NOT_FOUND_PAYMENT') return null;
    if (response.status === 400 && definitiveDeclines.has(result.code)) {
      throw new ApiError('CARD_DECLINED', 422, '카드사 승인이 거절되었습니다.');
    }
    throw new ApiError('BILLING_UNAVAILABLE', 503, '결제 결과를 확인할 수 없습니다. 구독 상태를 다시 확인해주세요.');
  }
  return {
    issue: (authKey, customerKey, idempotency) => call('/v1/billing/authorizations/issue', {
      payload: { authKey, customerKey }, idempotency,
    }),
    findOrder: orderId => call('/v1/payments/orders/' + encodeURIComponent(orderId), { allowMissing: true }),
    charge: (key, order) => call('/v1/billing/' + encodeURIComponent(key), {
      payload: { amount: order.amount, customerKey: order.customerKey, orderId: order.id, orderName: 'ORBIS 구직자 월 구독' },
      idempotency: order.id,
    }),
  };
}
