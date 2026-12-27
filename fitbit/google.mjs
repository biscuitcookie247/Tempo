// Google Health API client + normalizer. This is where Fitbit data lives now.
// Docs: https://developers.google.com/health   Read-only: only ".readonly" scopes are ever requested.
const DAY = 864e5, MIN = 60e3;
const S = 'https://www.googleapis.com/auth/googlehealth.';
export const SCOPES = [`${S}activity_and_fitness.readonly`, `${S}health_metrics_and_measurements.readonly`, `${S}sleep.readonly`];
export const URLS = { auth: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', api: 'https://health.googleapis.com' };

export class GoogleError extends Error {
  constructor(status, message, signIn) { super(message); this.status = status; this.signIn = !!signIn; }
}
export const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
export const addDays = (s, n) => new Date(Date.parse(s) + n * DAY).toISOString().slice(0, 10);

// Whole numbers arrive as text ("8123"), decimals as numbers. Missing or below zero means "no reading".
const num = v => { const n = typeof v === 'string' && v.trim() ? Number(v) : v; return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null; };
const gt0 = v => num(v) || null;
const p2 = n => String(n ?? 0).padStart(2, '0');
const civilDate = d => (d?.year ? `${d.year}-${p2(d.month)}-${p2(d.day)}` : null);
const secs = s => (typeof s === 'string' && /^-?[\d.]+s$/.test(s) ? parseFloat(s) : null);
// Local wall-clock time as "YYYY-MM-DDTHH:MM". Google sends it ready-made; if not, work it out from the UTC offset.
const local = (civil, at, offset) => {
  const d = civilDate(civil?.date);
  if (d) return `${d}T${p2(civil.time?.hours)}:${p2(civil.time?.minutes)}`;
  const t = Date.parse(at); return Number.isNaN(t) ? null : new Date(t + (secs(offset) ?? 0) * 1000).toISOString().slice(0, 16);
};
const dateParts = s => { const [year, month, day] = s.split('-').map(Number); return { date: { year, month, day } }; };

/** Trades a sign-in code or a refresh token for an access token. */
export async function token(c, params) {
  let r;
  try {
    r = await fetch(c.urls.token, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, ...params }), signal: AbortSignal.timeout(20e3) });
  } catch { throw new GoogleError(502, 'Couldn’t reach Google. Try again in a moment.'); }
  const j = await r.json().catch(() => ({}));
  if (r.ok && j.access_token) return j;
  if (j.error === 'invalid_grant') throw new GoogleError(401, 'Google signed you out. Sign in again to keep going.', true);
  if (j.error === 'invalid_client') throw new GoogleError(502, 'Google didn’t accept the client ID or secret. Check both in Cloudflare.');
  if (r.status === 429) throw new GoogleError(429, 'Google is limiting requests. Try again in a few minutes.');
  throw new GoogleError(502, 'Google couldn’t complete the sign-in. Try again in a moment.');
}

export const newShared = () => ({ token: null, cache: new Map() });

export class Google {
  /**
   * Make one of these per incoming request. Cloudflare cancels a request that waits on another
   * request's promise, so only finished values (the token, past responses) live in `shared`,
   * and each signed-in person has a `shared` of their own.
   */
  constructor({ config, refresh, shared = newShared() }) {
    this.c = config; this.refresh = refresh; this.shared = shared;
    this.pending = null; this.flight = new Map(); this.active = 0; this.queue = [];
  }
  async getToken(force) {
    const t = this.shared.token;
    if (!force && t && t.exp - Date.now() > 2 * MIN) return t.value;
    this.pending ??= token(this.c, { grant_type: 'refresh_token', refresh_token: this.refresh }).then(j => {
      this.shared.token = { value: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 }; return j.access_token;
    }).finally(() => { this.pending = null; });
    return this.pending;
  }
  // At most 5 in flight, to stay well inside the per-person limit.
  async slot(fn) {
    if (this.active >= 5) await new Promise(r => this.queue.push(r)); else this.active++;
    try { return await fn(); } finally { const next = this.queue.shift(); if (next) next(); else this.active--; }
  }
  async call(path, body, ttl = 3 * MIN) {
    const { cache } = this.shared, key = path + (body ? JSON.stringify(body) : ''), hit = cache.get(key);
    if (hit && hit.until > Date.now()) return hit.value;
    if (!this.flight.has(key)) this.flight.set(key, this.slot(() => this.request(path, body)).then(value => {
      if (cache.size > 250) cache.delete(cache.keys().next().value);
      cache.set(key, { value, until: Date.now() + ttl }); return value;
    }).finally(() => this.flight.delete(key)));
    return this.flight.get(key);
  }
  async request(path, body) {
    let fresh = false;
    for (let attempt = 0; ; attempt++) {
      let r;
      const auth = await this.getToken(fresh);
      try {
        r = await fetch(`${this.c.urls.api}/v4/users/me/dataTypes/${path}`, {
          method: body ? 'POST' : 'GET', headers: { accept: 'application/json', authorization: `Bearer ${auth}`, ...(body ? { 'content-type': 'application/json' } : {}) },
          ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(30e3),
        });
      } catch { throw new GoogleError(502, 'Couldn’t reach Google. Try again in a moment.'); }
      fresh = false;
      if (r.status === 401 && attempt === 0) { fresh = true; continue; }
      if ((r.status === 429 || r.status >= 500) && attempt < 2) {
        await new Promise(s => setTimeout(s, Math.min(Number(r.headers.get('retry-after')) || 2 ** attempt, 8) * 1000)); continue;
      }
      if (r.ok) return r.json();
      const why = await r.text();
      if (r.status === 429) throw new GoogleError(429, 'Google is limiting requests. Try again in a few minutes.');
      if (r.status === 401) throw new GoogleError(401, 'Google signed you out. Sign in again to keep going.', true);
      if (r.status === 403 && /SERVICE_DISABLED|has not been used|is disabled/i.test(why)) throw new GoogleError(503, 'The Google Health API isn’t turned on for your Google Cloud project yet.');
      console.error('Google Health', r.status, path.split('?')[0], why.slice(0, 300));
      throw new GoogleError(502, `Google returned an error (${r.status}).`);
    }
  }

  /** Daily totals. Google caps the range per request, so long ranges are cut into pieces. */
  async rollup(type, start, end, ttl) {
    const max = type === 'heart-rate' || type === 'total-calories' ? 14 : 90, jobs = [];
    for (let a = start; a <= end; a = addDays(a, max)) {
      const last = addDays(a, max - 1) < end ? addDays(a, max - 1) : end;
      jobs.push(this.call(`${type}/dataPoints:dailyRollUp`, { range: { start: dateParts(a), end: dateParts(addDays(last, 1)) }, windowSizeDays: 1, pageSize: max }, ttl));
    }
    const field = type.replace(/-(\w)/g, (_, c) => c.toUpperCase());
    return (await Promise.all(jobs)).flatMap(r => r.rollupDataPoints ?? []).filter(p => p[field]).map(p => [civilDate(p.civilStartTime?.date), p[field]]);
  }
  /** Every record of one type, with duplicates from other devices already merged by Google. */
  async records(type, filter, { size = 1000, pages = 8, ttl } = {}) {
    const field = type.replace(/-(\w)/g, (_, c) => c.toUpperCase()), out = [];
    for (let i = 0, next = ''; i < pages; i++) {
      const q = new URLSearchParams({ filter, pageSize: String(size), ...(next ? { pageToken: next } : {}) });
      const r = await this.call(`${type}/dataPoints:reconcile?${q}`, null, ttl);
      for (const p of r.dataPoints ?? []) if (p[field]) out.push({ ...p[field], id: p.dataPointName });
      next = r.nextPageToken; if (!next) break;
    }
    return out;
  }

  /** One tidy record per calendar day, oldest first. */
  async days(end, count, today = end) {
    const start = addDays(end, 1 - count), after = addDays(end, 1), missing = [];
    const ttl = end < addDays(today, -7) ? 12 * 60 * MIN : 3 * MIN;
    const part = async (name, p) => {
      try { return await p; } catch (e) {
        // Being signed out, limited or switched off stops everything; one missing metric doesn't.
        if (e.signIn || e.status === 429 || e.status === 503) throw e;
        missing.push(name); return [];
      }
    };
    const between = f => `${f} >= "${start}" AND ${f} < "${after}"`;
    const daily = type => this.records(type, between(`${type.replaceAll('-', '_')}.date`), { ttl });
    const [steps, dist, active, zone, burned, hr, rhr, hrv, spo2, resp, vo2, temp, weight, fat, sleep] = await Promise.all([
      this.rollup('steps', start, end, ttl), // Not wrapped: if even steps fail, say so instead of showing blanks
      part('dist', this.rollup('distance', start, end, ttl)), part('active', this.rollup('active-energy-burned', start, end, ttl)),
      part('im', this.rollup('active-zone-minutes', start, end, ttl)), part('burned', this.rollup('total-calories', start, end, ttl)), part('hrMax', this.rollup('heart-rate', start, end, ttl)),
      part('rhr', daily('daily-resting-heart-rate')), part('hrv', daily('daily-heart-rate-variability')), part('spo2', daily('daily-oxygen-saturation')),
      part('resp', daily('daily-respiratory-rate')), part('vo2', daily('daily-vo2-max')), part('temp', daily('daily-sleep-temperature-derivations')),
      part('weight', this.records('weight', between('weight.sample_time.civil_time'), { ttl })), part('fat', this.records('body-fat', between('body_fat.sample_time.civil_time'), { ttl })),
      part('sleep', this.records('sleep', between('sleep.interval.civil_end_time'), { size: 25, ttl })),
    ]);
    const out = new Map(); for (let d = start; d <= end; d = addDays(d, 1)) out.set(d, { date: d });
    const put = (d, o) => { const row = out.get(d); if (row) for (const k in o) if (o[k] != null) row[k] = o[k]; };
    for (const [d, v] of steps) put(d, { steps: num(v.countSum) });
    for (const [d, v] of dist) put(d, { dist: num(v.millimetersSum) == null ? null : num(v.millimetersSum) / 1000 });
    for (const [d, v] of active) put(d, { active: num(v.kcalSum) });
    for (const [d, v] of burned) put(d, { burned: gt0(v.kcalSum) });
    for (const [d, v] of zone) put(d, { im: ['sumInFatBurnHeartZone', 'sumInCardioHeartZone', 'sumInPeakHeartZone'].reduce((a, k) => a + (num(v[k]) ?? 0), 0) });
    for (const [d, v] of hr) put(d, { hrMin: gt0(v.beatsPerMinuteMin), hrMax: gt0(v.beatsPerMinuteMax) });
    for (const x of rhr) put(civilDate(x.date), { rhr: gt0(x.beatsPerMinute) });
    for (const x of hrv) put(civilDate(x.date), { hrv: gt0(x.averageHeartRateVariabilityMilliseconds) });
    for (const x of spo2) put(civilDate(x.date), { spo2: gt0(x.averagePercentage) });
    for (const x of resp) put(civilDate(x.date), { resp: gt0(x.breathsPerMinute) });
    for (const x of vo2) put(civilDate(x.date), { vo2: gt0(x.vo2Max) });
    for (const x of temp) put(civilDate(x.date), { temp: gt0(x.nightlyTemperatureCelsius) });
    const at = x => local(x.sampleTime?.civilTime, x.sampleTime?.physicalTime, x.sampleTime?.utcOffset) ?? '';
    const inOrder = list => [...list].sort((a, b) => (at(a) < at(b) ? -1 : 1)); // The day's last reading wins
    for (const x of inOrder(weight)) put(at(x).slice(0, 10), { weight: gt0(x.weightGrams) && x.weightGrams / 1000 });
    for (const x of inOrder(fat)) put(at(x).slice(0, 10), { fat: gt0(x.percentage) });
    const nights = new Map();
    for (const x of sleep) { const n = night(x); if (n) nights.set(n.date, [...(nights.get(n.date) ?? []), n]); }
    for (const [d, list] of nights) {
      const main = list.find(n => n.main) ?? list.filter(n => !n.isNap).sort((a, b) => b.total - a.total)[0];
      if (!main) continue; // Only naps that day
      const { date, main: _m, isNap, ...s } = main;
      put(d, { sleep: { ...s, nap: list.filter(n => n !== main).reduce((t, n) => t + n.total, 0) } });
    }
    // A day with no steps, heart rate or sleep is a day the band wasn't worn: leave it blank instead of zero.
    for (const row of out.values()) if (!row.steps && !row.hrMax && !row.rhr && !row.sleep) for (const k of ['steps', 'dist', 'active', 'burned', 'im']) delete row[k];
    return { days: [...out.values()], missing: [...new Set(missing)] };
  }

  /** Heart rate for one day, averaged every 2 minutes. The phone says when its own midnight was. */
  async day(from, to) {
    const hr = [];
    for (let i = 0, pageToken; i < 6; i++) {
      const r = await this.call('heart-rate/dataPoints:rollUp', { range: { startTime: from, endTime: to }, windowSize: '120s', pageSize: 1440, ...(pageToken ? { pageToken } : {}) });
      for (const p of r.rollupDataPoints ?? []) { const v = gt0(p.heartRate?.beatsPerMinuteAvg); if (v) hr.push([Math.round((Date.parse(p.startTime) - Date.parse(from)) / MIN), Math.round(v)]); }
      pageToken = r.nextPageToken; if (!pageToken) break;
    }
    return { hr: hr.filter(p => p[0] >= 0 && p[0] <= 1500).sort((a, b) => a[0] - b[0]) };
  }

  /** Up to 50 workouts that started before a local time, newest first. */
  async activities(before) {
    const list = await this.records('exercise', `exercise.interval.civil_start_time < "${before}"`, { size: 25, pages: 2 });
    return list.map(activity).filter(a => a.start).sort((a, b) => (a.start < b.start ? 1 : -1));
  }

  async profile(date) {
    const list = await this.records('daily-heart-rate-zones', `daily_heart_rate_zones.date >= "${addDays(date, -14)}" AND daily_heart_rate_zones.date < "${addDays(date, 1)}"`, { ttl: 60 * MIN })
      .catch(e => { if (e.signIn || e.status === 429) throw e; return []; });
    const z = list.sort((a, b) => (civilDate(a.date) < civilDate(b.date) ? 1 : -1))[0]?.heartRateZones ?? [];
    const floors = z.map(x => gt0(x.minBeatsPerMinute)).filter(Boolean).sort((a, b) => a - b).slice(-4);
    return { zones: floors.length === 4 ? floors : null };
  }
}

function night(x) {
  const i = x.interval ?? {}, to = local(i.civilEndTime, i.endTime, i.endUtcOffset), from = local(i.civilStartTime, i.startTime, i.startUtcOffset), m = {};
  for (const s of x.summary?.stagesSummary ?? []) m[s.type] = (m[s.type] ?? 0) + (num(s.minutes) ?? 0);
  if (!Object.keys(m).length) for (const s of x.stages ?? []) m[s.type] = (m[s.type] ?? 0) + (Date.parse(s.endTime) - Date.parse(s.startTime)) / MIN || 0;
  const deep = m.DEEP ?? 0, rem = m.REM ?? 0, light = m.LIGHT ?? 0, total = gt0(x.summary?.minutesAsleep) ?? (deep + rem + light || m.ASLEEP || 0), r = Math.round;
  if (!total || !to) return null;
  // Short or older records only say asleep or awake. Count that time as light so the parts still add up.
  return { date: to.slice(0, 10), main: !!x.metadata?.mainSleep, isNap: !!x.metadata?.nap, total: r(total), deep: r(deep), rem: r(rem), light: r(deep + rem + light ? light : total), awake: r(num(x.summary?.minutesAwake) ?? m.AWAKE ?? 0), from: from?.slice(11) ?? null, to: to.slice(11), staged: deep + rem > 0 };
}

function activity(x) {
  const i = x.interval ?? {}, m = x.metricsSummary ?? {}, z = m.heartRateZoneDurations, mm = v => (gt0(v) ? num(v) / 1000 : null);
  const total = (Date.parse(i.endTime) - Date.parse(i.startTime)) / 1000, time = secs(x.activeDuration) || total || null, dist = mm(m.distanceMillimeters);
  return {
    id: x.id ?? i.startTime, name: x.displayName ?? null, type: String(x.exerciseType ?? 'other').toLowerCase(),
    start: local(i.civilStartTime, i.startTime, i.startUtcOffset), secs: time, dist, up: mm(m.elevationGainMillimeters),
    speed: mm(m.averageSpeedMillimetersPerSecond) ?? (dist && time ? dist / time : null), kcal: gt0(m.caloriesKcal), hr: gt0(m.averageHeartRateBeatsPerMinute),
    zm: gt0(m.activeZoneMinutes), steps: gt0(m.steps), zones: z ? ['lightTime', 'moderateTime', 'vigorousTime', 'peakTime'].map(k => Math.round((secs(z[k]) ?? 0) / 60)) : null,
  };
}
