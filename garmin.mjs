// Garmin Connect Personal API client + normalizer.
// Docs: https://developer.garmin.com/gc-developer-program/personal/personal-api/
// Read-only. The key is exchanged for a 24-hour token; the browser never sees either.

const TOKEN_PATH = '/personalapitoken-service/personal-api/personal-api-key/token';
const DAY = 864e5;
const MIN = 60e3;

export class GarminError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export const newShared = () => ({ token: null, cache: new Map() });

export const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
export const addDays = (s, n) => new Date(Date.parse(s) + n * DAY).toISOString().slice(0, 10);

// Garmin timestamps are "2026-12-22T07:30:00.0" with no zone, or plain milliseconds. Read both as UTC.
const ts = s => (typeof s === 'number' ? s : s ? Date.parse(String(s).replace(' ', 'T').replace(/(\.\d+)?Z?$/, '') + 'Z') : NaN);
// Garmin uses negative numbers for "no reading", so anything below zero becomes null.
const pos = v => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const gt0 = v => (pos(v) ? v : null);

export class Garmin {
  /**
   * Make one of these per incoming request. Cloudflare cancels a request that waits on another
   * request's promise, so only finished values (the token, past responses) live in `shared`.
   */
  constructor({ apiKey, base = 'https://personal.connectapi.garmin.com', fetcher = (...a) => fetch(...a), shared = newShared() }) {
    this.apiKey = apiKey; this.base = base; this.fetcher = fetcher; this.shared = shared;
    this.pending = null; this.flight = new Map();
    this.active = 0; this.queue = [];
  }

  async getToken(force) {
    const t = this.shared.token;
    if (!force && t && t.exp - Date.now() > 60 * MIN) return t.value;
    // Several requests can arrive together; they share one exchange.
    this.pending ??= this.exchange().finally(() => { this.pending = null; });
    return this.pending;
  }

  async exchange() {
    let r;
    try {
      r = await this.fetcher(this.base + TOKEN_PATH, {
        method: 'POST', headers: { Accept: '*/*', Authorization: `ApiKey ${this.apiKey}` },
        signal: AbortSignal.timeout(30e3),
      });
    } catch { throw new GarminError(502, "Couldn't reach Garmin. Check your internet connection."); }
    if (r.status === 429) throw new GarminError(429, 'Garmin is limiting requests. Try again in a few minutes.');
    if (r.status >= 500) throw new GarminError(502, 'Garmin is having trouble right now. Try again later.');
    if (!r.ok) throw new GarminError(401, 'Garmin did not accept this key. It may have expired or been deleted.');
    const value = (await r.text()).trim().replace(/^"|"$/g, '');
    let exp;
    try { exp = JSON.parse(atob(value.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).exp * 1000; } catch { /* below */ }
    if (!exp) throw new GarminError(502, 'Garmin sent back something unexpected instead of an access token.');
    this.shared.token = { value, exp };
    return value;
  }

  // At most 3 requests in flight, so a full year of history doesn't trip Garmin's limits.
  async slot(fn) {
    if (this.active >= 3) await new Promise(r => this.queue.push(r));
    else this.active++;
    try { return await fn(); } finally {
      const next = this.queue.shift();
      if (next) next(); else this.active--;
    }
  }

  async get(path, ttl = 3 * MIN) {
    const { cache } = this.shared, hit = cache.get(path);
    if (hit && hit.until > Date.now()) return hit.value;
    if (!this.flight.has(path)) this.flight.set(path, this.slot(() => this.request(path)).then(value => {
      if (cache.size > 200) cache.delete(cache.keys().next().value);
      cache.set(path, { value, until: Date.now() + ttl });
      return value;
    }).finally(() => this.flight.delete(path)));
    return this.flight.get(path);
  }

  async request(path) {
    let fresh = false;
    for (let attempt = 0; ; attempt++) {
      let r;
      try {
        r = await this.fetcher(this.base + path, {
          headers: { Accept: 'application/json', Authorization: `Bearer ${await this.getToken(fresh)}` },
          signal: AbortSignal.timeout(30e3),
        });
      } catch (e) {
        if (e instanceof GarminError) throw e;
        throw new GarminError(502, "Couldn't reach Garmin. Check your internet connection.");
      }
      fresh = false;
      if (r.status === 401 && attempt === 0) { fresh = true; continue; }
      if ((r.status === 429 || r.status >= 500) && attempt < 2) {
        const wait = Math.min(Number(r.headers.get('retry-after')) || 2 ** attempt, 8);
        await new Promise(s => setTimeout(s, wait * 1000));
        continue;
      }
      if (r.status === 429) throw new GarminError(429, 'Garmin is limiting requests. Try again in a few minutes.');
      if (!r.ok) throw new GarminError(r.status === 401 ? 401 : 502, `Garmin returned an error (${r.status}).`);
      const text = await r.text();
      return text ? JSON.parse(text) : null; // An empty body means "nothing recorded"
    }
  }

  clear() { this.shared.cache.clear(); }

  /** One tidy record per calendar day, oldest first. */
  async days(end, count) {
    const start = addDays(end, 1 - count);
    const part = async (name, p) => {
      try { return await p; } catch (e) {
        // A bad key or a rate limit stops everything; one missing metric doesn't.
        if (e.status === 401 || e.status === 429) throw e;
        missing.push(name); return null;
      }
    };
    const missing = [];
    const sleepCalls = [];
    for (let to = end; to >= start; to = addDays(to, -31)) {
      const from = addDays(to, -30) < start ? start : addDays(to, -30);
      const ttl = to === end ? 3 * MIN : 12 * 60 * MIN;
      sleepCalls.push(part('sleep', this.get(`/sleep-service/sleep/dailySleepSummariesByDate?startDate=${from}&endDate=${to}`, ttl)));
    }
    // The main call isn't wrapped: with no daily summaries there is nothing to show.
    const [sum, hrv, vo2, weight, ...sleep] = await Promise.all([
      this.get(`/usersummary-service/v2/dailysummaries?startDate=${start}&endDate=${end}`),
      part('hrv', this.get(`/hrv-service/hrv/daily/${start}/${end}`)),
      part('vo2', this.get(`/metrics-service/metrics/maxmet/daily/${start}/${end}`)),
      part('weight', this.get(`/weight-service/weight/range/${start}/${end}?includeAll=true`)),
      ...sleepCalls,
    ]);
    const out = new Map();
    for (let d = start; d <= end; d = addDays(d, 1)) out.set(d, { date: d });
    const put = (d, o) => { const row = out.get(String(d ?? '').slice(0, 10)); if (row) Object.assign(row, o); };
    for (const x of sum?.data ?? []) put(x.calendarDate, daily(x));
    for (const x of sleep.flat()) if (x) put(x.calendarDate, { sleep: night(x) });
    for (const x of hrv?.hrvSummaries ?? []) if (pos(x.lastNightAvg)) put(x.calendarDate, {
      hrv: x.lastNightAvg, hrvWeek: pos(x.weeklyAvg), hrvStatus: x.status ?? null,
      hrvLow: pos(x.baseline?.balancedLow), hrvHigh: pos(x.baseline?.balancedUpper),
    });
    for (const x of vo2 ?? []) {
      const v = x?.generic ?? x?.cycling ?? x?.rowing;
      const n = gt0(v?.vo2MaxPreciseValue) ?? gt0(v?.vo2MaxValue);
      if (n) put(v.calendarDate, { vo2: n });
    }
    for (const x of weight?.dailyWeightSummaries ?? []) {
      const w = x.latestWeight; if (!gt0(w?.weight)) continue;
      put(x.summaryDate, { weight: kg(w.weight), fat: gt0(w.bodyFat), muscle: gt0(w.muscleMass) && kg(w.muscleMass) });
    }
    return { days: [...out.values()], missing: [...new Set(missing)] };
  }

  /** Minute-level curves for one day. Times are minutes since local midnight. */
  async day(date) {
    const quiet = p => p.catch(e => { if (e.status === 401 || e.status === 429) throw e; return null; });
    const battery = `/wellness-service/wellness/bodyBattery/reports/daily?startDate=${date}&endDate=${date}`;
    const some = r => (Array.isArray(r) ? r[0] : r)?.bodyBatteryValuesArray?.some(v => typeof v?.at(-1) === 'number' && v.length > 1);
    // On its own this report has only about six readings a day. "chunks" asks for the low and high of every 15 minutes.
    const [hr, bb] = await Promise.all([
      quiet(this.get(`/wellness-service/wellness/dailyHeartRate?date=${date}`)),
      quiet(this.get(`${battery}&chunks=96`)).then(r => (some(r) ? r : quiet(this.get(battery)))),
    ]);
    const b = Array.isArray(bb) ? bb[0] : bb;
    const cols = b?.bodyBatteryValueDescriptorDTOList ?? [];
    const col = cols.find(c => /bodybatterylevel/i.test(c.bodyBatteryValueDescriptorKey ?? ''))?.bodyBatteryValueDescriptorIndex;
    return {
      date,
      hr: curve(hr, hr?.heartRateValues, 1),
      bb: curve(b, b?.bodyBatteryValuesArray, col),
    };
  }

  async activities(start, limit) {
    const list = await this.get(`/activitylist-service/activities/search/activities?start=${start}&limit=${limit}`);
    return (Array.isArray(list) ? list : []).map(activity);
  }

  async profile(date) {
    const quiet = p => p.catch(e => { if (e.status === 401 || e.status === 429) throw e; return null; });
    const [s, zones, age] = await Promise.all([
      quiet(this.get('/userprofile-service/userprofile/settings', 60 * MIN)),
      quiet(this.get('/biometric-service/heartRateZones/v2', 60 * MIN)),
      quiet(this.get(`/fitnessage-service/fitnessage/v2/${date}`, 60 * MIN)),
    ]);
    const z = (zones ?? []).find(x => x.sport === 'DEFAULT') ?? zones?.[0];
    return {
      metric: s?.measurementSystem ? s.measurementSystem === 'metric' : null,
      zones: z ? [z.zone1Floor, z.zone2Floor, z.zone3Floor, z.zone4Floor, z.zone5Floor, z.maxHeartRateUsed] : null,
      fitnessAge: gt0(age?.fitnessAge), realAge: gt0(age?.chronologicalAge),
    };
  }
}

// Garmin's docs say kilograms, real responses use grams. No adult weighs over 500 kg, so tell them apart by size.
export const kg = v => (v > 500 ? v / 1000 : v);

function daily(x) {
  const m = x.movement ?? {}, s = x.stress ?? {}, b = x.bodyBattery ?? {}, im = x.intensityMinutes ?? {}, h = x.hydration ?? {};
  const mins = v => (pos(v) == null ? null : Math.round(v / MIN));
  const hasIm = pos(im.moderate) != null || pos(im.vigorous) != null;
  return {
    steps: pos(m.steps?.value), stepGoal: gt0(m.steps?.goal), dist: pos(m.steps?.distanceInMeters),
    floors: pos(m.floorsAscended?.value), floorGoal: gt0(m.floorsAscended?.goal),
    active: pos(x.calories?.burnedActive), burned: pos(x.calories?.burnedTotal), eaten: gt0(x.calories?.consumedValue),
    rhr: gt0(x.heartRate?.restingValue), hrMin: gt0(x.heartRate?.minValue), hrMax: gt0(x.heartRate?.maxValue),
    // Garmin counts vigorous minutes double toward the weekly goal.
    im: hasIm ? (pos(im.moderate) ?? 0) + 2 * (pos(im.vigorous) ?? 0) : null, imGoal: gt0(im.goal),
    stress: pos(s.avgLevel), stressMax: gt0(s.maxLevel),
    stressSplit: [mins(s.restDurationInMillis), mins(s.lowStressDurationInMillis), mins(s.mediumStressDurationInMillis), mins(s.highStressDurationInMillis)],
    bbHigh: gt0(b.maxValue), bbLow: gt0(b.minValue), bbNow: gt0(b.latestValue) ?? gt0(b.endOfDayValue),
    bbUp: pos(b.chargedValue), bbDown: pos(b.drainedValue),
    water: gt0(h.consumedInFractionalMl), waterGoal: gt0(h.goalInFractionalMl) ?? gt0(h.goalInMl),
    resp: gt0(x.respiration?.avgValue), spo2: gt0(x.pulseOx?.avgValue),
  };
}

// Sleep need is documented without a unit. Real values are minutes; anything over a day's worth must be seconds.
const need = v => (gt0(v) == null ? null : Math.round(v > 1440 ? v / 60 : v));

function night(x) {
  const total = gt0(x.sleepTimeSeconds);
  if (!total) return null;
  const min = v => Math.round((pos(v) ?? 0) / 60);
  const clock = s => { const t = ts(s); return Number.isNaN(t) ? null : new Date(t).toISOString().slice(11, 16); };
  return {
    total: Math.round(total / 60), deep: min(x.deepSleepSeconds), rem: min(x.remSleepSeconds),
    light: min(x.lightSleepSeconds), awake: min(x.awakeSleepSeconds), nap: min(x.napTimeSeconds),
    score: gt0(x.sleepScores?.overall?.value), need: need(x.sleepNeed?.actual),
    from: clock(x.sleepStartTimestampLocal ?? x.autoSleepStartTimestampLocal), to: clock(x.sleepEndTimestampLocal ?? x.autoSleepEndTimestampLocal), hr: gt0(x.avgHeartRate),
  };
}

function curve(meta, rows, valueCol) {
  if (!Array.isArray(rows)) return [];
  const t0 = ts(meta.startTimestampGMT);
  const shift = ts(meta.startTimestampLocal) - t0;
  if (Number.isNaN(t0) || Number.isNaN(shift)) return [];
  const midnight = Math.floor((t0 + shift) / DAY) * DAY;
  return rows.filter(r => Array.isArray(r) && typeof r[0] === 'number').map(r => {
    const v = r[valueCol ?? r.findLastIndex((c, i) => i > 0 && typeof c === 'number')];
    return [Math.round((r[0] + shift - midnight) / MIN), gt0(v)];
  }).filter(p => p[0] >= 0 && p[0] <= 1500).sort((a, b) => a[0] - b[0]);
}

function activity(a) {
  return {
    id: a.activityId, name: a.activityName ?? null, type: a.activityType?.typeKey ?? 'other',
    start: a.startTimeLocal ? String(a.startTimeLocal).replace(' ', 'T').slice(0, 16) : null,
    secs: gt0(a.duration), moving: gt0(a.movingDuration), dist: gt0(a.distance), up: gt0(a.elevationGain),
    speed: gt0(a.averageSpeed), top: gt0(a.maxSpeed), kcal: gt0(a.calories), hr: gt0(a.averageHR), hrMax: gt0(a.maxHR),
    aero: gt0(a.aerobicTrainingEffect), anaero: gt0(a.anaerobicTrainingEffect), load: gt0(a.activityTrainingLoad),
    cadence: gt0(a.averageRunningCadenceInStepsPerMinute), power: gt0(a.avgPower), bb: a.differenceBodyBattery || null,
    sets: gt0(a.activeSets) ?? gt0(a.totalSets), reps: gt0(a.totalReps), pr: !!a.isPR,
    exercises: (a.summarizedExerciseSets ?? []).filter(e => e?.sets).map(e => ({
      name: e.subCategory || e.category || 'Exercise', sets: e.sets, reps: gt0(e.reps), weight: gt0(e.maxWeight) && kg(e.maxWeight),
    })),
  };
}
