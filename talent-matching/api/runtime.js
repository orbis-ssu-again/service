import { configurationError, createSupabasePilotHandler } from '../src/pilot-runtime.js';

export function createVercelHandler(env = process.env, request = fetch) {
  const defaultOrigin = env.VERCEL_PROJECT_PRODUCTION_URL && 'https://' + env.VERCEL_PROJECT_PRODUCTION_URL;
  const handle = createSupabasePilotHandler({ ...env, ORBIS_PILOT_ORIGIN: env.ORBIS_PILOT_ORIGIN ?? defaultOrigin }, request);
  return (req, res) => {
    const url = new URL(req.url, 'https://route.invalid');
    let route = url.pathname;
    if (route === '/api/runtime') {
      const operation = url.searchParams.get('orbis_route') ?? '';
      route = operation === 'health' ? '/health' : operation === 'tick' ? '/tick'
        : /^[A-Za-z]+\.[A-Za-z]+$/.test(operation) ? '/api/' + operation : '/not-found';
    }
    if (route === '/api/batch-tick') route = '/tick';
    req.url = route;
    return handle(req, res);
  };
}

let handler;
export default function (req, res) {
  if (!handler) {
    try {
      handler = createVercelHandler();
    } catch {
      res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(configurationError));
      return;
    }
  }
  return handler(req, res);
}
