// A stand-in for Garmin's servers, shaped like the documented responses, for testing without a key.
import http from 'node:http';
export function mock({ port = 0, now = Date.now(), delay = 0 } = {}) {
  const log = [], state = { tokens: 0, expireOnce: false, limitOnce: false, breakHrv: false };
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const range = (a, b) => { const o = []; for (let t = Date.parse(a); t <= Date.parse(b); t += 864e5) o.push(new Date(t).toISOString().slice(0, 10)); return o; };
  const s = http.createServer((q, r) => setTimeout(() => {
    const u = new URL(q.url, 'http://x'), p = u.pathname, g = k => u.searchParams.get(k); log.push(p + u.search);
    const send = (o, c = 200) => { r.writeHead(c, { 'content-type': 'application/json' }); r.end(o === undefined ? '' : JSON.stringify(o)); };
    if (p.endsWith('/personal-api-key/token')) {
      if (q.method !== 'POST' || q.headers.authorization !== 'ApiKey good-key') return send({}, 401);
      state.tokens++; r.writeHead(200, { 'content-type': 'text/plain' }); return r.end(`${b64({})}.${b64({ exp: Math.floor(now / 1000) + 86400, n: state.tokens })}.sig`);
    }
    if (!/^Bearer \S+\.\S+\.sig$/.test(q.headers.authorization ?? '')) return send({}, 401);
    if (state.expireOnce) { state.expireOnce = false; return send({}, 401); }
    if (state.limitOnce) { state.limitOnce = false; r.writeHead(429, { 'retry-after': '1' }); return r.end(); }
    const days = (a, b, max) => { const d = range(a, b); if (d.length > max) { send(undefined, 400); return null; } return d; };
    let m, d;
    if (p === '/usersummary-service/v2/dailysummaries') return (d = days(g('startDate'), g('endDate'), 366)) && send({ data: d.map((x, i) => i % 9 === 4
      ? { calendarDate: x, movement: { steps: { goal: 7500, value: 0 } }, heartRate: {}, stress: { avgLevel: -1, maxLevel: -1 }, bodyBattery: {}, calories: { burnedTotal: 1700, burnedActive: 0 } }
      : { calendarDate: x, movement: { steps: { goal: 7500, value: 6000 + i % 7 * 700, distanceInMeters: 5100.5 }, floorsAscended: { goal: 10, value: 8.2 } }, calories: { burnedActive: 420, burnedTotal: 2200 }, heartRate: { minValue: 48, maxValue: 151, restingValue: 55 + i % 3 }, intensityMinutes: { goal: 150, moderate: 10, vigorous: 12 }, stress: { avgLevel: 29, maxLevel: 91, restDurationInMillis: 2.4e7 }, bodyBattery: { minValue: 18, maxValue: 88, chargedValue: 61, drainedValue: 58, latestValue: 44 }, hydration: { goalInMl: 2000, consumedInFractionalMl: 0 }, respiration: { avgValue: 14 }, pulseOx: null }) });
    if (p === '/sleep-service/sleep/dailySleepSummariesByDate') return (d = days(g('startDate'), g('endDate'), 31)) && send(d.filter((_, i) => i % 3 !== 1).map(x => ({ calendarDate: x, sleepTimeSeconds: 26400, deepSleepSeconds: 5400, remSleepSeconds: 6000, lightSleepSeconds: 15000, awakeSleepSeconds: 900, sleepStartTimestampLocal: Date.parse(`${x}T00:12:00Z`), sleepEndTimestampLocal: `${x}T07:47:00.0`, sleepScores: { overall: { value: 81, qualifierKey: 'GOOD' }, nullKey: null }, avgHeartRate: 56 })));
    if ((m = /^\/hrv-service\/hrv\/daily\/(.+)\/(.+)$/.exec(p))) { if (state.breakHrv) return send({}, 400); return send({ hrvSummaries: range(m[1], m[2]).filter((_, i) => i % 3 !== 1).map(x => ({ calendarDate: x, lastNightAvg: 61, weeklyAvg: 60, status: 'BALANCED', baseline: { lowUpper: 48, balancedLow: 52, balancedUpper: 71 } })) }); }
    if ((m = /^\/metrics-service\/metrics\/maxmet\/daily\/(.+)\/(.+)$/.exec(p))) return send([{ generic: { calendarDate: m[2], vo2MaxPreciseValue: 46.3, vo2MaxValue: 46 }, cycling: null }]);
    if ((m = /^\/weight-service\/weight\/range\/(.+)\/(.+)$/.exec(p))) return send({ dailyWeightSummaries: [{ summaryDate: m[2], latestWeight: { weight: 72500, bodyFat: null } }] });
    if (p === '/wellness-service/wellness/dailyHeartRate') { const t = Date.parse(g('date')) + 5 * 36e5; return send({ startTimestampGMT: `${g('date')}T05:00:00.0`, startTimestampLocal: `${g('date')}T00:00:00.0`, heartRateValues: Array.from({ length: 300 }, (_, i) => [t + i * 24e4, i % 50 === 7 ? null : 60 + i % 40]) }); }
    if (p === '/wellness-service/wellness/bodyBattery/reports/daily') { if (g('chunks') && state.noChunks) return send(undefined, 400); const t = Date.parse(g('startDate')) + 5 * 36e5; return send([{ date: g('startDate'), startTimestampGMT: `${g('startDate')}T05:00:00.0`, startTimestampLocal: `${g('startDate')}T00:00:00.0`, bodyBatteryValueDescriptorDTOList: [{ bodyBatteryValueDescriptorIndex: 0, bodyBatteryValueDescriptorKey: 'timestamp' }, { bodyBatteryValueDescriptorIndex: 1, bodyBatteryValueDescriptorKey: 'bodyBatteryLevel' }], bodyBatteryValuesArray: g('chunks') && !state.noChunks ? Array.from({ length: 144 }, (_, i) => [t + i * 45e4, i < 56 ? 40 + Math.round(i * .86) : 88 - Math.round((i - 56) / 2)]) : [[t, 40], [t + 36e5 * 7, 88], [t + 36e5 * 18, 44]] }]); }
    if (p === '/activitylist-service/activities/search/activities') return send([{ activityId: 991, activityName: '<img src=x onerror=alert(1)>', activityType: { typeKey: 'strength_training' }, startTimeLocal: `${new Date(now).toISOString().slice(0, 10)} 17:30:00`, duration: 3100.4, calories: 260, averageHR: 111, maxHR: 149, activeSets: 12, totalReps: 110, summarizedExerciseSets: [{ category: 'BENCH_PRESS', sets: 4, reps: 32, maxWeight: 61235 }, { category: 'UNKNOWN', sets: null }] }]);
    if (p === '/userprofile-service/userprofile/settings') return send({ measurementSystem: 'statute_us' });
    if (p === '/biometric-service/heartRateZones/v2') return send([{ sport: 'DEFAULT', zone1Floor: 98, zone2Floor: 117, zone3Floor: 137, zone4Floor: 156, zone5Floor: 176, maxHeartRateUsed: 196 }]);
    if (p.startsWith('/fitnessage-service/')) { r.writeHead(204); return r.end(); }
    send({}, 404);
  }, delay));
  return new Promise(ok => s.listen(port, '127.0.0.1', () => ok({ base: `http://127.0.0.1:${s.address().port}`, log, state, close: () => s.close() })));
}
if (process.argv[1]?.endsWith('mock-garmin.mjs')) mock({ port: 4999, delay: 150 }).then(m => console.log('mock at', m.base));
