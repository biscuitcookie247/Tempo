// Runs Tempo for Fitbit on Cloudflare's free plan.
import { createApp, PAGE_HEADERS } from './app.mjs';

let env;
const app = createApp({ config: () => ({ clientId: env.GOOGLE_CLIENT_ID?.trim(), clientSecret: env.GOOGLE_CLIENT_SECRET?.trim(), ...(env.TEST_URLS ? { urls: JSON.parse(env.TEST_URLS) } : {}) }) });
export default {
  async fetch(request, e) {
    env = e;
    if (new URL(request.url).pathname.startsWith('/api/')) return app(request);
    const r = await e.ASSETS.fetch(request), h = new Headers(r.headers);
    for (const [k, v] of Object.entries(PAGE_HEADERS)) h.set(k, v);
    return new Response(r.body, { status: r.status, headers: h });
  },
};
