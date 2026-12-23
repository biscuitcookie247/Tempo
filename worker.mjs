// Runs Tempo on Cloudflare's free plan so it works anywhere, with your computer off.
import { createApp, PAGE_HEADERS } from './app.mjs';

let app, env;
export default {
  async fetch(request, e) {
    env = e;
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) {
      const r = await e.ASSETS.fetch(request);
      const h = new Headers(r.headers);
      for (const [k, v] of Object.entries(PAGE_HEADERS)) h.set(k, v);
      return new Response(r.body, { status: r.status, headers: h });
    }
    // This address is on the open internet: with no strong passcode it serves nothing.
    if ((e.PASSCODE ?? '').trim().length < 12) {
      return Response.json({ error: 'Add a PASSCODE secret of 12 or more characters.' }, { status: 503 });
    }
    app ??= createApp({ config: () => ({ apiKey: env.GARMIN_API_KEY?.trim(), passcode: env.PASSCODE?.trim(), ...(env.GARMIN_BASE ? { base: env.GARMIN_BASE } : {}) }) });
    return app(request);
  },
};
