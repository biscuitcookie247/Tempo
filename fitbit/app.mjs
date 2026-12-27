// Handles sign-in and requests. Nothing is stored on the server: each phone keeps its own Google
// sign-in inside an encrypted cookie that only this app can open.
import { Google, GoogleError, SCOPES, URLS, newShared, token, isDate, addDays } from './google.mjs';

const YEAR = 365 * 864e5, enc = new TextEncoder(), dec = new TextDecoder();
const json = (body, status = 200, extra = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra } });
const go = (to, ...cookies) => { const h = new Headers({ location: to, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }); for (const c of cookies) h.append('set-cookie', c); return new Response(null, { status: 302, headers: h }); };
const b64 = a => btoa(String.fromCharCode(...new Uint8Array(a))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const un64 = s => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
const sha = s => crypto.subtle.digest('SHA-256', enc.encode(s));
const random = () => b64(crypto.getRandomValues(new Uint8Array(32)));

const key = async c => crypto.subtle.importKey('raw', await sha(`tempo-fitbit:${c.clientSecret}`), 'AES-GCM', false, ['encrypt', 'decrypt']);
async function seal(c, use, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12)), data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(use) }, await key(c), enc.encode(JSON.stringify(value))));
  const all = new Uint8Array(12 + data.length); all.set(iv); all.set(data, 12); return b64(all);
}
async function unseal(c, use, text) {
  try {
    const all = un64(text), v = JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12), additionalData: enc.encode(use) }, await key(c), all.slice(12))));
    return v.exp > Date.now() ? v : null;
  } catch { return null; }
}
const cookieOf = (request, name) => new RegExp(`(?:^|;\\s*)${name}=([^;]+)`).exec(request.headers.get('cookie') ?? '')?.[1];

/** config(): { clientId, clientSecret, urls? } */
export function createApp({ config }) {
  const people = new Map(); // One private cache per signed-in person, so nobody can ever see someone else's
  const mine = async refresh => {
    const id = b64(await sha(refresh)), s = people.get(id) ?? newShared();
    people.delete(id); people.set(id, s); if (people.size > 20) people.delete(people.keys().next().value); return s;
  };

  return async function handle(request) {
    const url = new URL(request.url), path = url.pathname, q = url.searchParams, raw = config(), c = { ...raw, urls: { ...URLS, ...raw.urls } };
    const secure = url.protocol === 'https:' ? '; Secure' : '', back = `${url.origin}/api/google`;
    const cookie = (name, value, age, site) => `${name}=${value}; Path=/; Max-Age=${age}; HttpOnly; SameSite=${site}${secure}`;
    try {
      if (request.method === 'POST') {
        const origin = request.headers.get('origin'); // Other websites can't send requests here
        if (!/^application\/json/.test(request.headers.get('content-type') ?? '') || (origin && new URL(origin).host !== url.host)) return json({ error: 'Request refused.' }, 403);
      } else if (request.method !== 'GET') return json({ error: 'Not supported.' }, 405);

      const ready = !!(c.clientId && c.clientSecret), box = cookieOf(request, 'tempo'), me = ready && box ? await unseal(c, 'session', box) : null;
      if (path === '/api/status') return json({ configured: ready, signedIn: !!me, back });
      if (!ready) return json({ error: 'Not set up yet.' }, 409);

      if (path === '/api/connect') {
        const state = random(), verifier = random();
        const to = `${c.urls.auth}?${new URLSearchParams({ client_id: c.clientId, redirect_uri: back, response_type: 'code', scope: SCOPES.join(' '), access_type: 'offline', prompt: 'consent', state, code_challenge: b64(await sha(verifier)), code_challenge_method: 'S256' })}`;
        // Lax, because Google sends the phone back here from its own site.
        return go(to, cookie('tempo_go', await seal(c, 'connect', { state, verifier, exp: Date.now() + 15 * 60e3 }), 900, 'Lax'));
      }
      if (path === '/api/google') {
        const done = (why, ...more) => go(why ? `/?problem=${why}` : '/', cookie('tempo_go', '', 0, 'Lax'), ...more);
        const start = await unseal(c, 'connect', cookieOf(request, 'tempo_go') ?? '');
        if (!start || q.get('state') !== start.state) return done('expired');
        if (q.get('error') || !q.get('code')) return done('denied');
        let t; try { t = await token(c, { grant_type: 'authorization_code', code: q.get('code'), redirect_uri: back, code_verifier: start.verifier }); } catch (e) { return done(/client ID/.test(e.message) ? 'client' : 'google'); }
        const got = new Set(String(t.scope ?? '').split(' ')); if (!SCOPES.every(s => got.has(s))) return done('boxes'); // Google lets people untick permissions
        if (!t.refresh_token) return done('google');
        return done('', cookie('tempo', await seal(c, 'session', { r: t.refresh_token, exp: Date.now() + YEAR }), YEAR / 1000, 'Strict'));
      }
      if (path === '/api/logout' && request.method === 'POST') return json({ ok: true }, 200, { 'set-cookie': cookie('tempo', '', 0, 'Strict') });

      if (!me) return json({ error: 'Sign in first.', signIn: true }, 401);
      const shared = await mine(me.r); if (q.get('fresh') === '1') shared.cache.clear();
      const g = new Google({ config: c, refresh: me.r, shared });

      // The phone sends its own date, because a cloud server's "today" can be a day off.
      const T = new Date().toISOString().slice(0, 10), date = q.get('date') ?? T;
      if (!isDate(date) || date > addDays(T, 1)) return json({ error: 'Bad date.' }, 400);
      if (path === '/api/days') return json(await g.days(date, Math.min(62, Math.max(1, Math.trunc(Number(q.get('count') ?? 31)) || 1)), T));
      if (path === '/api/day') {
        const from = Date.parse(q.get('from')), to = Date.parse(q.get('to')), h = (to - from) / 36e5;
        if (!(h >= 23 && h <= 25)) return json({ error: 'Bad date.' }, 400);
        return json({ date, ...await g.day(new Date(from).toISOString(), new Date(to).toISOString()) });
      }
      if (path === '/api/activities') {
        const before = q.get('before') ?? ''; if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(before)) return json({ error: 'Bad date.' }, 400);
        return json(await g.activities(`${before}:59`));
      }
      if (path === '/api/profile') return json(await g.profile(date));
      return json({ error: 'Not found.' }, 404);
    } catch (e) {
      if (e instanceof GoogleError) return json({ error: e.message, ...(e.signIn ? { signIn: true } : {}) }, e.status);
      if (e instanceof SyntaxError) return json({ error: 'That response could not be read.' }, 502);
      console.error(e); return json({ error: 'Something went wrong.' }, 500);
    }
  };
}

export const PAGE_HEADERS = {
  'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff',
};
