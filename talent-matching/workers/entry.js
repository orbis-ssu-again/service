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
  fetch(request, env, ctx) {
    const url = new URL(request.url);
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
