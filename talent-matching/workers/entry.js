import { googleEnabled, googleHandler, readMember } from '../src/features/google-auth.js';
import { pageShell } from '../src/page-shell.js';
import { httpServerHandler } from 'cloudflare:node';
import { createServer } from 'node:http';
import { billingRequest, renewSubscriptions } from '../src/features/billing/runtime.js';
import { configurationError, createSupabasePilotHandler } from '../src/pilot-runtime.js';

const googleRequest = googleHandler();
const loginPolicy = "default-src 'self'; script-src 'self' https://accounts.google.com/gsi/client; "
  + "connect-src 'self' https://accounts.google.com/gsi/; frame-src https://accounts.google.com/gsi/; "
  + "style-src 'self' https://accounts.google.com/gsi/style; img-src 'self' data:; "
  + "base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
const pages = new Set(['/recommend', '/login', '/', '/candidate', '/company', '/matches', '/jobs', '/pilot', '/subscribe']);
const checkoutPolicy = "default-src 'self'; script-src 'self' https://js.tosspayments.com; "
  + "connect-src 'self' https://*.tosspayments.com https://*.toss.im; "
  + "frame-src https://*.tosspayments.com https://*.toss.im; "
  + "img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
let api;

function createApi(env) {
  const handle = createSupabasePilotHandler(env);
  return httpServerHandler(createServer((req, res) => {
    const { pathname } = new URL(req.url, 'https://route.invalid');
    req.url = pathname === '/api/batch-tick' ? '/tick' : pathname;
    return handle(req, res);
  }));
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const google = url.pathname.match(/^\/api\/google\.(start|verify|me|logout)$/)?.[1];
    const billing = url.pathname.match(/^\/api\/billing\.([a-z]+)$/)?.[1];
    const publicApplication = url.pathname === '/api/subscription.applyPublic' && env.ORBIS_SUBSCRIPTIONS_ENABLED === '1';
    if (request.method === 'POST' && (url.pathname === '/api/discovery.match' || publicApplication || billing || google === 'verify' || /^\/api\/outreach\.(suggest|send)$/.test(url.pathname))) {
      const key = url.pathname + ':' + (request.headers.get('CF-Connecting-IP') ?? 'unknown');
      const { success } = await env.SUBSCRIPTION_LIMIT.limit({ key });
      if (!success) {
        return Response.json({ error: { code: 'RATE_LIMITED', message: '잠시 후 다시 신청해주세요.' } },
          { status: 429, headers: { 'Cache-Control': 'no-store', 'Retry-After': '60' } });
      }
    }
    if (google) return googleRequest(request, env, google);
    if (billing) return billingRequest(request, env, billing);
    if (url.pathname === '/health' || url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      if (!api) {
        try {
          api = createApi(env);
        } catch {
          return Response.json(configurationError, { status: 503, headers: { 'Cache-Control': 'no-store' } });
        }
      }
      return api.fetch(request, env, ctx);
    }
    if ((request.method === 'GET' || request.method === 'HEAD') && pages.has(url.pathname)) {
      const asset = await env.ASSETS.fetch(new URL('/', url));
      if (!asset.ok) return asset;
      const headers = new Headers(asset.headers);
      for (const key of ['etag', 'content-length', 'content-encoding', 'last-modified']) headers.delete(key);
      headers.set('Cache-Control', 'private, no-store');
      if (url.pathname === '/subscribe' && ['test', 'live'].includes(env.ORBIS_BILLING_MODE)) {
        headers.set('Content-Security-Policy', checkoutPolicy);
      }
      const enabled = googleEnabled(env) && url.origin === env.ORBIS_PILOT_ORIGIN;
      const operatorPage = enabled && url.pathname === '/' && /(?:^|;\s*)__Host-orbis=/.test(request.headers.get('cookie') ?? '');
      if (url.pathname === '/login' || operatorPage) {
        if (!enabled) return Response.redirect(url.origin + '/pilot', 302);
        headers.set('Content-Security-Policy', loginPolicy);
        headers.set('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
        headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
      }
      const body = request.method === 'HEAD' ? null : pageShell(await asset.text(), url.pathname, {
        google: enabled, member: enabled && Boolean(readMember(request, env)),
        pilot: true, subscriptions: env.ORBIS_SUBSCRIPTIONS_ENABLED === '1',
        hasSession: /(?:^|;\s*)__Host-orbis=/.test(request.headers.get('cookie') ?? ''),
      });
      return new Response(body, { headers });
    }
    return env.ASSETS.fetch(request);
  },
  scheduled(_controller, env, ctx) {
    ctx.waitUntil(renewSubscriptions(env));
  },
};
