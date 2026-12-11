export class OrbisApiError extends Error {
  constructor(info, status) {
    super(info?.message ?? '서버에 연결하지 못했습니다.');
    this.code = info?.code ?? 'CONNECTION_FAILED';
    this.details = info?.details;
    this.status = status;
  }
}

async function request(mode, operation, args, token) {
  let response;
  try {
    response = await fetch('/' + mode + '/' + operation, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
      body: JSON.stringify(args),
    });
  } catch {
    throw new OrbisApiError();
  }
  const payload = await response.json();
  if (!response.ok) throw new OrbisApiError(payload.error, response.status);
  return payload.data;
}

export const listAccounts = mode => request(mode, 'demo.accounts', {});

export async function signIn(mode, accountId) {
  const session = await request(mode, 'demo.signIn', { account_id: accountId });
  const read = (operation, args = {}) => request(mode, operation, args, session.token);
  return {
    actor: session.actor, mode, noticeVersion: session.notice_version, read,
    write(operation, args = {}, operationId = crypto.randomUUID()) {
      return read(operation, { ...args, operation_id: operationId });
    },
    signOut: () => read('demo.signOut'),
  };
}

export const submitSubscription = (args, operationId) =>
  request('api', 'subscription.applyPublic', { ...args, operation_id: operationId });

export const billingOperation = (operation, args) => request('api', 'billing.' + operation, args);

export async function billingPlan() {
  const response = await fetch('/api/billing.plan', { cache: 'no-store' });
  if (!response.ok || !response.headers.get('Content-Type')?.includes('application/json')) return null;
  return (await response.json()).data;
}

export async function siteStatus() {
  const response = await fetch('/health');
  const status = await response.json();
  if (!response.ok) throw new OrbisApiError(status.error, response.status);
  return status;
}

export async function pilotSignIn(code) {
  await request('api', 'auth.signIn', { code });
}

export async function pilotSession() {
  const read = (operation, args = {}) => request('api', operation, args);
  const session = await read('auth.me');
  return {
    actor: session.actor, mode: 'api', pilot: true, noticeVersion: session.notice_version, read,
    subscriptionsEnabled: session.subscriptions_enabled !== false,
    write(operation, args = {}, operationId = crypto.randomUUID()) {
      return read(operation, { ...args, operation_id: operationId });
    },
    signOut: () => read('auth.signOut'),
  };
}
