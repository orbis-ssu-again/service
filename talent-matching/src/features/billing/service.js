import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { ApiError, requireThat, validate } from '../../core/errors.js';

const day = 86400000;
const kst = 9 * 3600000;
const leaseMs = 180000;
const maxChargeRetryMs = 6 * day;
const managementPattern = /^[a-f0-9]{64}$/;
const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const digest = value => createHash('sha256').update(value).digest('hex');
const recordsFor = state => state?.pilot?.billing ?? {};

function nextMonth(time, anchorDay) {
  const local = new Date(time + kst);
  const year = local.getUTCFullYear();
  const month = local.getUTCMonth() + 1;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return Date.UTC(year, month, Math.min(anchorDay, last)) - kst;
}

function billingKeyVault(hexKey) {
  const key = Buffer.from(hexKey, 'hex');
  return {
    encrypt(value, customer) {
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, nonce);
      cipher.setAAD(Buffer.from(customer));
      const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
      return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString('base64url');
    },
    decrypt(value, customer) {
      const bytes = Buffer.from(value, 'base64url');
      const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
      decipher.setAAD(Buffer.from(customer));
      decipher.setAuthTag(bytes.subarray(12, 28));
      return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
    },
  };
}

function brief(record) {
  return {
    status: record.cancelledAt ? 'cancelled' : record.status,
    amount: record.amount, mode: record.mode, customer_key: record.customerKey,
    next_charge_at: record.cancelledAt || ['payment_failed', 'review'].includes(record.status) ? null : record.nextAt ?? null,
    paid_until: record.paidUntil ?? null, last_order_id: record.lastOrder?.id ?? null,
    payments: (record.payments ?? []).slice(-12).reverse().map(({ id, amount, paidAt, receiptUrl }) =>
      ({ id, amount, paid_at: paidAt, receipt_url: receiptUrl ?? null })),
  };
}

function providerReceipt(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname.endsWith('.tosspayments.com') && !url.username && !url.password
      ? url.href : null;
  } catch { return null; }
}

function credentials(args) {
  validate(typeof args.application_id === 'string' && idPattern.test(args.application_id)
    && typeof args.management_code === 'string' && managementPattern.test(args.management_code), '신청 정보와 구독 관리 코드를 확인해주세요.');
  return { id: args.application_id, hash: digest(args.management_code) };
}

function owned(records, auth, mode, owner) {
  const record = records[auth.id];
  requireThat(record?.mode === mode && (record.owner ?? null) === owner && timingSafeEqual(Buffer.from(record.manageHash), Buffer.from(auth.hash)),
    'NOT_FOUND', 404, '이 코드의 구독 정보를 찾을 수 없습니다.');
  return record;
}

export function createBillingService({ transact, provider, plan, encryptionKey, owner = null, clock = Date.now }) {
  const vault = billingKeyVault(encryptionKey);
  const read = task => transact(state => state, state => task(recordsFor(state)));
  const write = task => transact(state => state, (state, persist) => {
    requireThat(state?.pilot, 'NOT_FOUND', 404, '구독 상담 신청을 먼저 접수해주세요.');
    const next = structuredClone(state);
    const records = next.pilot.billing ??= {};
    const result = task(records, next);
    persist(next);
    return result;
  });

  async function chargeOne(id) {
    const time = clock();
    const claim = await write(records => {
      const record = records[id];
      if (record?.mode !== plan.mode || !record.card || record.status === 'payment_failed'
        || record.status === 'review' || (record.nextAt ?? Infinity) > time
        || record.pending?.leaseUntil > time || (record.cancelledAt && !record.pending)) return null;
      const existing = record.pending;
      const order = record.pending ??= { id: randomUUID(), firstAttemptAt: time };
      order.leaseUntil = time + leaseMs;
      return { ...order, retry: Boolean(existing), amount: record.amount, customerKey: record.customerKey,
        cancelled: Boolean(record.cancelledAt), card: record.card };
    });
    if (!claim) return;

    let payment;
    let status;
    try {
      if (claim.retry) payment = await provider.findOrder(claim.id);
      if (!payment && !claim.cancelled && time - claim.firstAttemptAt < maxChargeRetryMs) {
        // A cancellation committed after the lease may still stop this attempt before it reaches the gateway.
        const cancelled = await read(records => Boolean(records[id]?.cancelledAt));
        if (!cancelled) payment = await provider.charge(vault.decrypt(claim.card, claim.customerKey), claim);
      }
      if (payment?.orderId === claim.id && payment.totalAmount === claim.amount && payment.status === 'DONE') status = 'paid';
      else if (payment || time - claim.firstAttemptAt >= maxChargeRetryMs) status = 'review';
      else status = 'abandoned';
    } catch (error) {
      status = error.code === 'CARD_DECLINED' ? 'payment_failed'
        : time - claim.firstAttemptAt >= maxChargeRetryMs ? 'review' : 'pending';
    }

    await write(records => {
      const record = records[id];
      if (record?.pending?.id !== claim.id || record.pending.leaseUntil !== claim.leaseUntil) return;
      if (status === 'pending') {
        record.pending.leaseUntil = clock() + leaseMs;
        return;
      }
      delete record.pending;
      if (status === 'paid') {
        const paidAt = Number.isFinite(Date.parse(payment.approvedAt)) ? Date.parse(payment.approvedAt) : time;
        const periodStart = Math.max(paidAt, record.paidUntil ?? 0);
        record.anchorDay ??= new Date(periodStart + kst).getUTCDate();
        record.paidUntil = nextMonth(periodStart, record.anchorDay);
        record.nextAt = record.paidUntil;
        record.status = 'active';
        record.lastOrder = {
          id: claim.id, amount: claim.amount, paidAt, paymentKey: payment.paymentKey,
          receiptUrl: providerReceipt(payment.receipt?.url),
        };
        (record.payments ??= []).push(record.lastOrder);
      } else if (status !== 'abandoned') {
        record.status = status;
        record.lastOrder = { id: claim.id, amount: claim.amount };
      }
      if (record.cancelledAt) delete record.card;
    });
  }

  return {
    async start(args) {
      const auth = credentials(args);
      validate(args.agreed === true && args.amount === plan.amount && args.terms_url === plan.termsUrl,
        '표시된 월 결제 금액과 자동 갱신 약관을 확인해주세요.');
      const time = clock();
      const candidate = await write((records, state) => {
        if (records[auth.id]) return owned(records, auth, plan.mode, owner);
        const application = state.automation?.applications[auth.id];
        requireThat(application?.audience === 'candidate' && application.purpose === 'checkout'
          && (application.subscriberHash ?? null) === owner && Date.parse(application.received_at) + day > time,
          'NOT_FOUND', 404, '최근 접수한 구직자 신청 정보를 확인해주세요.');
        const record = {
          owner, manageHash: auth.hash, customerKey: randomUUID(), amount: plan.amount, termsUrl: plan.termsUrl,
          mode: plan.mode, status: 'awaiting_card', agreedAt: time,
        };
        records[auth.id] = record;
        return record;
      });
      return brief(candidate);
    },
    async confirm(args) {
      const auth = credentials(args);
      validate(typeof args.auth_key === 'string' && /^[A-Za-z0-9_+=./-]{10,500}$/.test(args.auth_key), '카드 인증 정보를 확인해주세요.');
      const time = clock();
      const issued = await write(records => {
        const record = owned(records, auth, plan.mode, owner);
        requireThat(!record.cancelledAt && args.customer_key === record.customerKey,
          'BILLING_CONFLICT', 409, '이 구독에서 카드 인증을 다시 시작해주세요.');
        if (record.card) return null;
        requireThat(!owner || !Object.values(records).some(other => other !== record && other.owner === owner
          && other.mode === plan.mode && (other.pending || other.paidUntil > time || other.issueUntil > time
            || (!other.cancelledAt && other.card && other.status !== 'payment_failed'))),
          'BILLING_CONFLICT', 409, '이 계정에 이용 중이거나 처리 중인 구독이 있습니다. 구독 관리를 확인해 주세요.');
        requireThat(record.agreedAt + day > time, 'BILLING_CONFLICT', 409, '카드 인증 요청이 만료되었습니다.');
        requireThat(!record.issueUntil || record.issueUntil <= time, 'BILLING_IN_PROGRESS', 409, '카드 인증을 확인 중입니다.');
        record.issueUntil = time + leaseMs;
        return { customer: record.customerKey, until: record.issueUntil };
      });
      if (issued) {
        try {
          const result = await provider.issue(args.auth_key, issued.customer, 'issue-' + auth.id + '-' + digest(args.auth_key).slice(0, 24));
          requireThat(result.customerKey === issued.customer && typeof result.billingKey === 'string' && result.billingKey.length > 0,
            'BILLING_UNAVAILABLE', 503, '카드 등록 결과를 확인해주세요.');
          const card = vault.encrypt(result.billingKey, issued.customer);
          await write(records => {
            const record = owned(records, auth, plan.mode, owner);
            if (record.cancelledAt || record.issueUntil !== issued.until || clock() >= issued.until) return;
            record.card = card;
            record.nextAt = time;
            record.status = 'awaiting_payment';
            delete record.issueUntil;
          });
        } catch (error) {
          await write(records => {
            const record = owned(records, auth, plan.mode, owner);
            if (record.issueUntil === issued.until) delete record.issueUntil;
          });
          throw error;
        }
      }
      await chargeOne(auth.id);
      return read(records => brief(owned(records, auth, plan.mode, owner)));
    },
    async mine() {
      requireThat(owner,'UNAUTHENTICATED',401,'구독 계정으로 로그인해주세요.');
      return read(records => {
        const record = Object.values(records).filter(r => r.owner === owner && r.mode === plan.mode && r.status !== 'awaiting_card')
          .sort((a,b) => Number(b.paidUntil > clock()) - Number(a.paidUntil > clock()) || b.agreedAt - a.agreedAt)[0];
        requireThat(record, 'NOT_FOUND',404,'이 계정으로 결제한 내역이 없습니다.');
        return brief(record);
      });
    },
    async status(args) {
      const auth = credentials(args);
      return read(records => brief(owned(records, auth, plan.mode, owner)));
    },
    async cancel(args) {
      return write(records => {
        const record = owner && args.customer_key
          ? Object.values(records).find(r => r.owner === owner && r.mode === plan.mode && r.customerKey === args.customer_key)
          : owned(records, credentials(args), plan.mode, owner);
        requireThat(record, 'NOT_FOUND',404,'구독 정보를 찾을 수 없습니다.');
        record.cancelledAt ??= clock();
        if (!record.pending) delete record.card;
        return brief(record);
      });
    },
    async renew() {
      const time = clock();
      const ids = await read(records => Object.entries(records).filter(([, record]) =>
        record.mode === plan.mode && record.card && record.status !== 'payment_failed' && record.status !== 'review'
        && (!record.cancelledAt || record.pending) && record.nextAt <= time
        && !(record.pending?.leaseUntil > time)).slice(0, 4).map(([id]) => id));
      for (const id of ids) {
        try {
          await chargeOne(id);
        } catch (error) {
          console.error('ORBIS scheduled billing', error.code ?? error.name);
        }
      }
    },
  };
}
