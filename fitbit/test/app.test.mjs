import test from 'node:test';
import assert from 'node:assert/strict';
import { mock } from './mock-google.mjs';
import { createApp } from '../app.mjs';
import { Google, addDays, SCOPES } from '../google.mjs';

const m = await mock(); test.after(() => m.close());
const conf = { clientId: 'cid', clientSecret: 'csecret', urls: m.urls }, T = new Date(Date.now() - 5 * 36e5).toISOString().slice(0, 10), U = 'https://t.example';
const g = () => new Google({ config: conf, refresh: 'rt-1' }), make = (o = {}) => createApp({ config: () => ({ ...conf, ...o }) });
const get = (app, p, cookie) => app(new Request(U + p, { headers: cookie ? { cookie } : {} }));
async function signIn(app, tweak = x => x) {
  const a = await get(app, '/api/connect'), jar = a.headers.getSetCookie()[0].split(';')[0], b = await fetch(a.headers.get('location'), { redirect: 'manual' });
  return get(app, tweak(b.headers.get('location').slice(U.length)), jar);
}
const session = r => r.headers.getSetCookie().find(c => c.startsWith('tempo='))?.split(';')[0];

test('reads two months within every documented limit', async () => {
  const before = m.log.length, r = await g().days(T, 62, T), calls = m.log.slice(before);
  assert.deepEqual(r.missing, []); assert.equal(r.days.length, 62); assert.ok(!calls.some(x => x.startsWith('BAD')), calls.filter(x => x.startsWith('BAD')).join());
  assert.ok(calls.length < 45, `${calls.length} calls`); // Cloudflare's free plan allows 50 per visit
  const d = r.days.findLast(x => x.sleep && x.sleep.nap); assert.equal(d.sleep.total, 440); assert.equal(d.sleep.nap, 30); assert.equal(d.sleep.from, '00:12'); assert.equal(d.sleep.to, '07:47'); assert.equal(d.sleep.deep, 90);
  assert.equal(d.dist, 5100.5); assert.equal(d.im, 34); assert.equal(d.hrMax, 151); assert.equal(d.vo2, 46.3); assert.ok(r.days.some(x => x.weight === 72.5));
  const off = r.days.find(x => Date.parse(x.date) / 864e5 % 9 === 4); assert.deepEqual(Object.keys(off), ['date']);
});
test('heart rate runs on the phone’s own clock and follows pages', async () => {
  const y = addDays(T, -2), r = await g().day(`${y}T05:00:00.000Z`, `${addDays(y, 1)}T05:00:00.000Z`);
  assert.equal(r.hr.length, 720); assert.equal(r.hr[0][0], 0); assert.equal(r.hr.at(-1)[0], 1438);
});
test('workouts page back without gaps', async () => {
  const a = await g().activities(addDays(T, 1) + 'T00:00:59'), b = await g().activities(a.at(-1).start + ':59');
  assert.equal(a.length, 50); assert.ok(b.length); assert.equal(b[0].id, a.at(-1).id); assert.ok(a[0].start > a[1].start); assert.equal(a[0].secs, 3100.5); assert.deepEqual(a[0].zones, [20, 15, 5, 0]);
  assert.deepEqual((await g().profile(T)).zones, [30, 115, 140, 170]);
});
test('renews tokens, waits out limits, survives one missing metric', async () => {
  const x = g(); await x.getToken(); m.state.expireOnce = true; assert.ok((await x.profile(T)).zones);
  x.shared.cache.clear(); m.state.limitOnce = true; assert.ok((await x.profile(T)).zones);
  x.shared.cache.clear(); m.state.breakType = 'daily-heart-rate-variability'; const r = await x.days(T, 10, T); m.state.breakType = ''; assert.deepEqual(r.missing, ['hrv']);
  const n = m.state.refreshes, y = g(); await Promise.all([y.days(T, 14, T), y.profile(T)]); assert.equal(m.state.refreshes - n, 1);
});
test('sign-in end to end, with a cookie nobody can read or alter', async () => {
  const app = make(), r = await signIn(app), c = session(r); assert.equal(r.headers.get('location'), '/'); assert.ok(c); assert.ok(!c.includes('rt-1'));
  assert.match(r.headers.getSetCookie().find(x => x.startsWith('tempo=')), /HttpOnly; SameSite=Strict; Secure/);
  assert.equal(m.state.auth.scope, SCOPES.join(' ')); assert.ok(SCOPES.every(s => s.endsWith('.readonly'))); assert.equal(m.state.auth.redirect_uri, U + '/api/google');
  assert.equal((await get(app, '/api/days')).status, 401); assert.equal((await get(app, '/api/days?count=5&date=' + T, c)).status, 200);
  const i = c.length - 20; assert.equal((await get(app, '/api/days', c.slice(0, i) + (c[i] === 'A' ? 'B' : 'A') + c.slice(i + 1))).status, 401);
  assert.equal((await get(make({ clientSecret: 'other' }), '/api/days', c)).status, 401);
  const status = await (await get(app, '/api/status', c)).text(); assert.ok(!/csecret|rt-1/.test(status));
});
test('refuses forged, cancelled and partial sign-ins', async () => {
  const app = make(); assert.equal((await signIn(app, p => p.replace(/state=./, 'state=~'))).headers.get('location'), '/?problem=expired');
  assert.equal((await get(app, '/api/google?code=good-code&state=x')).headers.get('location'), '/?problem=expired');
  m.state.deny = true; assert.equal((await signIn(app)).headers.get('location'), '/?problem=denied'); m.state.deny = false;
  m.state.scope = SCOPES[0]; const r = await signIn(app); m.state.scope = null; assert.equal(r.headers.get('location'), '/?problem=boxes'); assert.equal(session(r), undefined);
  assert.equal((await signIn(make({ clientSecret: 'wrong' }))).headers.get('location'), '/?problem=client');
});
test('asks for a new sign-in once Google ends the old one', async () => {
  const app = make(), c = session(await signIn(app)); m.state.revoked = true; const r = await get(app, '/api/days?count=5', c); m.state.revoked = false;
  assert.equal(r.status, 401); assert.equal((await r.json()).signIn, true);
});
test('explains when the API is switched off, and rejects bad input', async () => {
  const app = make(), c = session(await signIn(app)); m.state.disabled = true; const r = await get(app, '/api/days?count=5', c); m.state.disabled = false;
  assert.equal(r.status, 503); assert.match((await r.json()).error, /isn’t turned on/);
  assert.equal((await get(app, '/api/days?date=2026-13-45', c)).status, 400); assert.equal((await get(app, '/api/day?from=x&to=y', c)).status, 400); assert.equal((await get(app, '/api/activities?before=x"', c)).status, 400);
  assert.equal((await app(new Request(U + '/api/logout', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: '{}' }))).status, 403);
  assert.equal((await get(make({ clientId: '' }), '/api/days')).status, 409);
});
