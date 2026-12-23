// Request handler shared by the desktop server (server.mjs) and the Cloudflare version (worker.mjs).
import { Garmin, GarminError, newShared, isDate, addDays } from './garmin.mjs';

const WEEK = 7 * 864e5;
const json = (body, status = 200, extra = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra },
});

async function sign(secret, text) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(text)))].map(b => b.toString(16).padStart(2, '0')).join('');
}
const same = (a, b) => {
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};

/**
 * config(): { apiKey, passcode, base? }
 * setup:    optional { allowed(request), save({apiKey, passcode}) }, desktop only
 */
export function createApp({ config, setup }) {
  let shared = null, sharedKey = null, fails = 0, lockedUntil = 0;

  const garmin = c => {
    if (!shared || sharedKey !== c.apiKey) { shared = newShared(); sharedKey = c.apiKey; }
    return new Garmin({ ...c, shared });
  };
  // Changing the key or the passcode changes this secret, which signs out every device.
  const secretOf = c => `tempo:${c.passcode}:${c.apiKey}`;
  const session = async (c, exp) => `${exp}.${await sign(secretOf(c), `session:${exp}`)}`;
  const signedIn = async (request, c) => {
    if (!c.passcode) return true;
    const raw = /(?:^|;\s*)tempo=([^;]+)/.exec(request.headers.get('cookie') ?? '')?.[1];
    const exp = Number(raw?.split('.')[0]);
    return !!raw && exp > Date.now() && same(raw, await session(c, exp));
  };

  return async function handle(request) {
    const url = new URL(request.url), path = url.pathname, q = url.searchParams;
    const c = config();
    try {
      if (request.method === 'POST') {
        // Other websites can't send JSON here, or from another origin.
        const origin = request.headers.get('origin');
        if (!/^application\/json/.test(request.headers.get('content-type') ?? '') || (origin && new URL(origin).host !== url.host)) {
          return json({ error: 'Request refused.' }, 403);
        }
      } else if (request.method !== 'GET') return json({ error: 'Not supported.' }, 405);

      if (path === '/api/status') {
        return json({ configured: !!c.apiKey, canSetup: !!setup?.allowed(request), signedIn: !!c.apiKey && await signedIn(request, c), passcode: !!c.passcode });
      }

      if (path === '/api/setup' && request.method === 'POST') {
        if (c.apiKey || !setup?.allowed(request)) return json({ error: 'Setup only works on the computer running the app.' }, 403);
        const b = await request.json();
        const apiKey = String(b.apiKey ?? '').trim(), passcode = String(b.passcode ?? '').trim();
        if (!apiKey) return json({ error: 'Paste your Garmin key first.' }, 400);
        if (passcode && passcode.length < 6) return json({ error: 'Use at least 6 characters for the passcode.' }, 400);
        await new Garmin({ ...c, apiKey }).getToken(); // Refuse a key that doesn't work before saving it
        await setup.save({ apiKey, passcode });
        return json({ ok: true }, 200, passcode ? { 'set-cookie': await cookie(request, { apiKey, passcode }) } : {});
      }

      if (!c.apiKey) return json({ error: 'Not set up yet.' }, 409);

      if (path === '/api/login' && request.method === 'POST') {
        if (Date.now() < lockedUntil) return json({ error: 'Too many tries. Wait a minute.' }, 429);
        const b = await request.json();
        const ok = same(await sign('cmp', String(b.passcode ?? '').trim()), await sign('cmp', c.passcode ?? ''));
        if (!ok) {
          if (++fails >= 5) { fails = 0; lockedUntil = Date.now() + 60e3; }
          return json({ error: "That passcode isn't right." }, 401);
        }
        fails = 0;
        return json({ ok: true }, 200, { 'set-cookie': await cookie(request, c) });
      }
      if (path === '/api/logout' && request.method === 'POST') return json({ ok: true }, 200, { 'set-cookie': 'tempo=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict' });

      if (!await signedIn(request, c)) return json({ error: 'Sign in first.', signIn: true }, 401);
      const g = garmin(c);
      if (q.get('fresh') === '1') g.clear();

      // The phone sends its own date, because a cloud server's "today" can be a day off.
      const date = q.get('date') ?? new Date().toISOString().slice(0, 10);
      if (!isDate(date) || date > addDays(new Date().toISOString().slice(0, 10), 1)) return json({ error: 'Bad date.' }, 400);
      const int = (name, def, max) => Math.min(max, Math.max(0, Math.trunc(Number(q.get(name) ?? def)) || 0));

      if (path === '/api/days') return json(await g.days(date, Math.max(1, int('count', 35, 365))));
      if (path === '/api/day') return json(await g.day(date));
      if (path === '/api/activities') return json(await g.activities(int('start', 0, 1e5), Math.max(1, int('limit', 50, 100))));
      if (path === '/api/profile') return json(await g.profile(date));
      return json({ error: 'Not found.' }, 404);
    } catch (e) {
      if (e instanceof GarminError) return json({ error: e.message, garmin: e.status }, e.status === 401 ? 502 : e.status);
      if (e instanceof SyntaxError) return json({ error: 'That response could not be read.' }, 502);
      console.error(e);
      return json({ error: 'Something went wrong.' }, 500);
    }
  };

  async function cookie(request, c) {
    const exp = Date.now() + 8 * WEEK;
    const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
    return `tempo=${await session(c, exp)}; Path=/; Max-Age=${8 * WEEK / 1000}; HttpOnly; SameSite=Strict${secure}`;
  }
}

export const PAGE_HEADERS = {
  'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff',
};
