import test from 'node:test';
import assert from 'node:assert/strict';
import { mock } from './mock-garmin.mjs';
import { createApp } from '../app.mjs';
import { Garmin } from '../garmin.mjs';
import worker from '../worker.mjs';

const T = new Date().toISOString().slice(0, 10);
const m = await mock(); test.after(() => m.close());
const make = (over = {}) => { let c = { apiKey: 'good-key', passcode: 'correct horse', base: m.base, ...over }; return createApp({ config: () => c }); };
const U = 'http://localhost:4820';
const get = (app, p, cookie) => app(new Request(U + p, { headers: cookie ? { cookie } : {} }));
const post = (app, p, body, headers = {}) => app(new Request(U + p, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }));

test('normalizes a full year and respects Garmin range limits', async () => {
  const g = new Garmin({ apiKey: 'good-key', base: m.base }), r = await g.days(T, 365);
  assert.equal(r.days.length, 365); assert.deepEqual(r.missing, []);
  assert.equal(r.days.at(-1).date, T); assert.equal(r.days.at(-1).weight, 72.5); assert.equal(r.days.at(-1).vo2, 46.3);
  const off = r.days[4]; assert.equal(off.stress, null); assert.equal(off.rhr, null);
  const n = r.days.find(d => d.sleep); assert.equal(n.sleep.total, 440); assert.equal(n.sleep.score, 81); assert.equal(n.sleep.to, '07:47'); assert.equal(n.sleep.from, '00:12');
  assert.equal(r.days[0].im, 34);
  assert.equal(r.days.filter(d => d.sleep).length > 200, true);
});
test('day curves use the wearer’s local clock', async () => {
  const d = await new Garmin({ apiKey: 'good-key', base: m.base }).day(T);
  assert.equal(d.bb.length, 144); assert.deepEqual(d.bb[56], [420, 88]); assert.equal(d.hr[0][0], 0); assert.equal(d.hr[7][1], null);
});
test('renews an expired token, waits out a rate limit, survives one missing metric', async () => {
  const g = new Garmin({ apiKey: 'good-key', base: m.base }); await g.getToken();
  m.state.expireOnce = true; assert.equal((await g.activities(0, 10)).length, 1);
  g.clear(); m.state.limitOnce = true; assert.equal((await g.activities(0, 10))[0].exercises[0].weight, 61.235);
  m.state.breakHrv = true; const r = await g.days(T, 10); m.state.breakHrv = false; assert.deepEqual(r.missing, ['hrv']);
});
test('one token exchange for many requests', async () => {
  const before = m.state.tokens, g = new Garmin({ apiKey: 'good-key', base: m.base }); await Promise.all([g.days(T, 60), g.profile(T), g.day(T)]);
  assert.equal(m.state.tokens - before, 1);
});
test('health data needs the passcode', async () => {
  const app = make(); assert.equal((await get(app, '/api/days')).status, 401);
  assert.equal((await post(app, '/api/login', { passcode: 'nope' })).status, 401);
  const r = await post(app, '/api/login', { passcode: 'correct horse' }), c = r.headers.get('set-cookie').split(';')[0];
  assert.equal((await get(app, '/api/days?count=5', c)).status, 200);
  assert.equal((await get(app, '/api/days', c.slice(0, -1) + (c.endsWith('0') ? '1' : '0'))).status, 401);
  assert.equal((await get(make({ passcode: 'something else' }), '/api/days', c)).status, 401);
  const body = JSON.stringify(await (await get(app, '/api/status')).json()); assert.ok(!body.includes('good-key'));
});
test('locks after five wrong passcodes', async () => {
  const app = make(); for (let i = 0; i < 5; i++) await post(app, '/api/login', { passcode: 'x' });
  assert.equal((await post(app, '/api/login', { passcode: 'correct horse' })).status, 429);
});
test('refuses other origins, bad dates and setup from elsewhere', async () => {
  const app = make(); assert.equal((await post(app, '/api/login', {}, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await post(app, '/api/setup', { apiKey: 'x' })).status, 403);
  assert.equal((await get(make({ passcode: '' }), '/api/days?date=2026-13-45')).status, 400);
});
test('setup checks the key before saving', async () => {
  let c = { base: m.base }, saved = 0; const app = createApp({ config: () => c, setup: { allowed: () => true, save: async n => { saved++; c = { ...c, ...n }; } } });
  const bad = await post(app, '/api/setup', { apiKey: 'wrong' }); assert.equal(bad.status, 502); assert.match((await bad.json()).error, /did not accept/); assert.equal(saved, 0);
  assert.equal((await post(app, '/api/setup', { apiKey: ' good-key ', passcode: 'secret1' })).status, 200); assert.equal(c.apiKey, 'good-key');
});
test('cloud version serves nothing without a strong passcode', async () => {
  const r = await worker.fetch(new Request('https://t.example/api/days'), { GARMIN_API_KEY: 'good-key', PASSCODE: 'short' }); assert.equal(r.status, 503);
  const e = { GARMIN_API_KEY: 'good-key', PASSCODE: 'a much longer one', GARMIN_BASE: m.base }; assert.equal((await worker.fetch(new Request('https://t.example/api/days'), e)).status, 401);
});
test('overlapping requests share finished values, never unfinished work', async () => {
  const { newShared } = await import('../garmin.mjs'), shared = newShared(), mk = () => new Garmin({ apiKey: 'good-key', base: m.base, shared });
  await Promise.all([mk().days(T, 31), mk().profile(T), mk().day(T)]);
  for (const x of shared.cache.values()) assert.equal(typeof x.value?.then, 'undefined');
  const n = m.log.length; await mk().days(T, 31); assert.equal(m.log.length, n);
});
test('falls back to the short Body Battery report', async () => {
  m.state.noChunks = true; const d = await new Garmin({ apiKey: 'good-key', base: m.base }).day(T); m.state.noChunks = false;
  assert.deepEqual(d.bb, [[0, 40], [420, 88], [1080, 44]]);
});
