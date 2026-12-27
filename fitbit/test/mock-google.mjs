// A stand-in for Google's sign-in and Google Health, strict about the documented rules, for testing without an account.
import http from 'node:http';
export function mock({ port = 0, delay = 0, tz = -5 } = {}) {
  const log = [], state = { refreshes: 0, revoked: false, expireOnce: false, limitOnce: false, breakType: '', disabled: false, scope: null };
  const DAY = 864e5, off = `${tz * 3600}s`, iso = t => new Date(t).toISOString(), dstr = t => iso(t).slice(0, 10), D = s => { const [year, month, day] = s.split('-').map(Number); return { year, month, day }; };
  const civ = t => ({ date: D(dstr(t + tz * 36e5)), time: { hours: new Date(t + tz * 36e5).getUTCHours(), minutes: new Date(t + tz * 36e5).getUTCMinutes() } });
  const n = s => Date.parse(s) / DAY, L = (d, h, m = 0) => Date.parse(d) + (h * 60 + m) * 6e4 - tz * 36e5; // local clock -> real time
  const off9 = d => n(d) % 9 === 4; // band not worn
  const span = (a, b) => { const o = []; for (let t = Date.parse(a); t < Date.parse(b); t += DAY) o.push(dstr(t)); return o; };
  const s = http.createServer((q, r) => { let body = ''; q.on('data', c => body += c); q.on('end', () => setTimeout(() => {
    const u = new URL(q.url, 'http://x'), send = (o, c = 200, h = {}) => { r.writeHead(c, { 'content-type': 'application/json', ...h }); r.end(JSON.stringify(o)); }, bad = m => { log.push('BAD ' + m); send({ error: { code: 400, message: m } }, 400); };
    log.push(`${q.method} ${u.pathname}`);
    if (u.pathname === '/auth') { state.auth = Object.fromEntries(u.searchParams); r.writeHead(302, { location: `${u.searchParams.get('redirect_uri')}?${state.deny ? 'error=access_denied' : 'code=good-code'}&state=${encodeURIComponent(u.searchParams.get('state'))}` }); return r.end(); }
    if (u.pathname === '/token') {
      const p = new URLSearchParams(body); if (p.get('client_id') !== 'cid' || p.get('client_secret') !== 'csecret') return send({ error: 'invalid_client' }, 401);
      if (p.get('grant_type') === 'authorization_code') return p.get('code') === 'good-code' && p.get('code_verifier')?.length >= 43 ? send({ access_token: 'at-0', expires_in: 3599, refresh_token: 'rt-1', scope: state.scope ?? state.auth?.scope ?? '' }) : send({ error: 'invalid_grant' }, 400);
      if (state.revoked || p.get('refresh_token') !== 'rt-1') return send({ error: 'invalid_grant' }, 400);
      return send({ access_token: `at-${++state.refreshes}`, expires_in: 3599 });
    }
    const m = /^\/v4\/users\/me\/dataTypes\/([a-z0-9-]+)\/dataPoints:(dailyRollUp|rollUp|reconcile)$/.exec(u.pathname); if (!m) return send({}, 404);
    if (!/^Bearer at-\d+$/.test(q.headers.authorization ?? '')) return send({}, 401);
    if (state.expireOnce) { state.expireOnce = false; return send({}, 401); }
    if (state.limitOnce) { state.limitOnce = false; return send({}, 429, { 'retry-after': '1' }); }
    if (state.disabled) return send({ error: { status: 'PERMISSION_DENIED', details: [{ reason: 'SERVICE_DISABLED' }] } }, 403);
    const [, type, op] = m, snake = type.replaceAll('-', '_'), camel = type.replace(/-(\w)/g, (_, c) => c.toUpperCase()); if (state.breakType === type) return send({}, 400);
    const now = Date.now(), today = dstr(now + tz * 36e5);
    if (op === 'dailyRollUp') {
      if (q.method !== 'POST') return bad('method'); const b = JSON.parse(body), f = x => `${x.date.year}-${String(x.date.month).padStart(2, '0')}-${String(x.date.day).padStart(2, '0')}`, days = span(f(b.range.start), f(b.range.end)), max = ['heart-rate', 'total-calories'].includes(type) ? 14 : 90;
      if (days.length > max || b.pageSize > max) return bad(`${type} range ${days.length}`);
      const v = d => ({ steps: { countSum: String(6000 + n(d) % 7 * 700) }, distance: { millimetersSum: '5100500' }, activeEnergyBurned: { kcalSum: 420.5 }, activeZoneMinutes: { sumInFatBurnHeartZone: '10', sumInCardioHeartZone: '24' }, totalCalories: { kcalSum: 2200.4 }, heartRate: { beatsPerMinuteAvg: 71.2, beatsPerMinuteMin: 48, beatsPerMinuteMax: 151 } })[camel];
      const none = { steps: { countSum: '0' }, totalCalories: { kcalSum: 1700 } }; if (!v(days[0])) return bad('no rollup for ' + type);
      return send({ rollupDataPoints: days.filter(d => d <= today && (!off9(d) || none[camel])).map(d => ({ civilStartTime: { date: D(d) }, civilEndTime: { date: D(dstr(Date.parse(d) + DAY)) }, [camel]: off9(d) ? none[camel] : v(d) })) });
    }
    if (op === 'rollUp') {
      const b = JSON.parse(body); if (type !== 'heart-rate' || b.windowSize !== '120s') return bad('window'); const a = Date.parse(b.range.startTime), z = Math.min(now, Date.parse(b.range.endTime)), all = [];
      for (let t = a; t < z; t += 12e4) all.push({ startTime: iso(t), endTime: iso(t + 12e4), heartRate: { beatsPerMinuteAvg: 62.4 + (t / 12e4 % 40) } });
      const i = Number(b.pageToken ?? 0); return send({ rollupDataPoints: all.slice(i, i + 500), ...(all.length > i + 500 ? { nextPageToken: String(i + 500) } : {}) });
    }
    const F = u.searchParams.get('filter') ?? '', size = Number(u.searchParams.get('pageSize')), page = Number(u.searchParams.get('pageToken') ?? 0);
    const field = { sleep: 'sleep.interval.civil_end_time', exercise: 'exercise.interval.civil_start_time', weight: 'weight.sample_time.civil_time', 'body-fat': 'body_fat.sample_time.civil_time' }[type] ?? `${snake}.date`;
    const parts = F.split(' AND ').map(x => /^(\S+) (>=|<) "([\dT:-]+)"$/.exec(x)); if (parts.some(x => !x || x[1] !== field)) return bad('filter ' + F); if ((type === 'sleep' || type === 'exercise') && size > 25) return bad('page size');
    const lo = parts.find(x => x[2] === '>=')?.[3] ?? '2026-06-01', hi = parts.find(x => x[2] === '<')?.[3] ?? '2099-01-01';
    const days = span(lo.slice(0, 10), dstr(Math.min(Date.parse(hi.slice(0, 10)) + DAY, Date.parse(today) + DAY))).filter(d => !off9(d) && (type === 'exercise' || d < hi)).reverse(); let list;
    const daily = o => days.map(d => ({ [camel]: { date: D(d), ...o(d) } })), slept = d => n(d) % 3 !== 1 || d === today;
    if (type === 'daily-resting-heart-rate') list = daily(d => ({ beatsPerMinute: String(55 + n(d) % 3) }));
    else if (type === 'daily-heart-rate-variability') list = daily(d => ({ averageHeartRateVariabilityMilliseconds: 58.3 + n(d) % 5 }));
    else if (type === 'daily-oxygen-saturation') list = daily(() => ({ averagePercentage: 96.4 })); else if (type === 'daily-respiratory-rate') list = daily(() => ({ breathsPerMinute: 14.6 }));
    else if (type === 'daily-vo2-max') list = daily(() => ({ vo2Max: 46.3 })); else if (type === 'daily-sleep-temperature-derivations') list = daily(() => ({ nightlyTemperatureCelsius: 33.7 }));
    else if (type === 'daily-heart-rate-zones') list = daily(() => ({ heartRateZones: [['LIGHT', 30, 114], ['MODERATE', 115, 139], ['VIGOROUS', 140, 169], ['PEAK', 170, 220]].map(([t, a, b]) => ({ heartRateZoneType: t, minBeatsPerMinute: String(a), maxBeatsPerMinute: String(b) })) }));
    else if (type === 'weight') list = days.filter((_, i) => i % 6 === 0).map(d => ({ weight: { weightGrams: 72500, sampleTime: { physicalTime: iso(L(d, 8)), utcOffset: off, civilTime: civ(L(d, 8)) } } }));
    else if (type === 'body-fat') list = [];
    else if (type === 'sleep') list = days.filter(slept).flatMap(d => { const mk = (a, b, nap, st) => ({ sleep: { interval: { startTime: iso(a), startUtcOffset: off, endTime: iso(b), endUtcOffset: off, civilStartTime: civ(a), civilEndTime: civ(b) }, metadata: { mainSleep: !nap, nap }, summary: { minutesAsleep: String(st.reduce((x, y) => x + (y[0] === 'AWAKE' ? 0 : y[1]), 0)), minutesAwake: '15', stagesSummary: st.map(([type, m]) => ({ type, minutes: String(m), count: '4' })) } } });
      return [...(n(d) % 6 === 2 && d !== today ? [mk(L(d, 14), L(d, 14, 35), true, [['ASLEEP', 30], ['AWAKE', 5]])] : []), mk(L(d, 0, 12), L(d, 7, 47), false, [['DEEP', 90], ['REM', 100], ['LIGHT', 250], ['AWAKE', 15]])]; });
    else if (type === 'exercise') list = days.filter(d => n(d) % 2 === 0).map(d => ({ dataPointName: 'users/1/dataTypes/exercise/dataPoints/' + d, exercise: { displayName: n(d) % 4 ? '<img src=x onerror=alert(1)>' : 'Weights', exerciseType: n(d) % 4 ? 'BIKING' : 'WEIGHTLIFTING', activeDuration: '3100.5s', interval: { startTime: iso(L(d, 6, 30)), endTime: iso(L(d, 7, 25)), startUtcOffset: off, civilStartTime: civ(L(d, 6, 30)) }, metricsSummary: { caloriesKcal: 260, averageHeartRateBeatsPerMinute: '111', activeZoneMinutes: '24', ...(n(d) % 4 ? { distanceMillimeters: 14200000, elevationGainMillimeters: 210000 } : {}), heartRateZoneDurations: { lightTime: '1200s', moderateTime: '900s', vigorousTime: '300s' } } } })).filter(x => { const c = x.exercise.interval.civilStartTime, p = v => String(v).padStart(2, '0'); return `${c.date.year}-${p(c.date.month)}-${p(c.date.day)}T${p(c.time.hours)}:${p(c.time.minutes)}:00` < (hi.length > 10 ? hi : hi + 'T'); });
    else return bad('unknown type ' + type);
    send({ dataPoints: list.slice(page, page + size), ...(list.length > page + size ? { nextPageToken: String(page + size) } : {}) });
  }, delay)); });
  return new Promise(ok => s.listen(port, '127.0.0.1', () => { const base = `http://127.0.0.1:${s.address().port}`; ok({ base, urls: { auth: base + '/auth', token: base + '/token', api: base }, log, state, close: () => s.close() }); }));
}
if (process.argv[1]?.endsWith('mock-google.mjs')) mock({ port: 4998, delay: 60 });
