import { httpServerHandler } from 'cloudflare:node';
import { createServer } from 'node:http';
import { configurationError, createSupabasePilotHandler } from '../src/pilot-runtime.js';

const pages = new Set(['/candidate', '/company', '/matches', '/pilot', '/subscribe']);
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
    if (request.method === 'POST' && url.pathname === '/api/subscription.applyPublic' && env.ORBIS_SUBSCRIPTIONS_ENABLED === '1') {
      const key = request.headers.get('CF-Connecting-IP') ?? 'unknown';
      const { success } = await env.SUBSCRIPTION_LIMIT.limit({ key });
      if (!success) {
        return Response.json({ error: { code: 'RATE_LIMITED', message: '잠시 후 다시 신청해주세요.' } },
          { status: 429, headers: { 'Cache-Control': 'no-store', 'Retry-After': '60' } });
      }
    }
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
      return env.ASSETS.fetch(new Request(new URL('/', url), request));
    }
    return env.ASSETS.fetch(request);
  },
};
