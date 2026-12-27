import { weeklyHistory } from './responderProfile';
import { readSignals, rng } from './learn';
import { autoPlan } from './autoPlan';
import { pickWorkout } from './periodization';
import { buildOutlook } from './dailyPlan';

const add = (k, n) => { const d = new Date(`${k}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const M = '2026-12-28';

test('signals recover a known effect and stay silent without data', () => {
  expect(readSignals({ today: M }).ready).toBe(false); const r = rng(3); const wellness = []; const activities = [];
  for (let i = 1; i <= 90; i++) { const day = add(M, -i); const form = (r() - 0.5) * 40; wellness.push({ id: add(day, -1), ctl: 60 + form, atl: 60 });
    activities.push({ start_date_local: `${day}T10:00:00`, moving_time: 5400, icu_intensity: 70, average_heartrate: 140, icu_weighted_avg_watts: 200 * Math.exp(0.02 * form / 10 - 0.0004 * i + (r() - 0.5) * 0.04) }); }
  const s = readSignals({ activities, wellness, today: M }); expect(s.form.v).toBeGreaterThan(1.4); expect(s.form.v).toBeLessThan(2.6); expect(s.form.lo).toBeGreaterThan(0); expect(s.trend.v).toBeGreaterThan(2.5);
});

/* the plan */
const hist = (T) => Array.from({ length: 119 }, (_, i) => add(T, -(i + 1))).flatMap(day => { const w = (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7; const m = { 1: 90, 2: 60, 3: 90, 5: 180, 6: 75 }[w]; return m ? [{ id: day, type: 'Ride', start_date_local: `${day}T10:00:00`, moving_time: m * 60, icu_training_load: m * 0.8, icu_intensity: 68, icu_weighted_avg_watts: 200 }] : []; });
const race = (date, c = 'RACE_B') => ({ id: date, category: c, name: `R${date}`, discipline: 'cx', start_date_local: `${date}T00:00:00` });
const run = (T, o = {}) => autoPlan({ activities: hist(T), wellness: Array.from({ length: 60 }, (_, i) => ({ id: add(T, -(i + 1)), ctl: 60, atl: 58 })), events: [race('2027-01-31', 'RACE_A')], today: T, weeks: 10, shock: true, ...o });
test('one concentrated block in construction, then an easy week, and the same plan seen from inside it', () => {
  const w = run(M).weeks; const i = w.findIndex(x => x.kind === 'shock'); expect(w.filter(x => x.kind === 'shock')).toHaveLength(1);
  expect(w[i].label).toBe('Construction'); expect(w[i].days.filter(d => d.type === 'vo2')).toHaveLength(4); expect(w[i + 1].kind).toBe('light');
  [0, 3, 5].forEach(k => { const again = run(add(w[i].start, k)).weeks[0]; expect(again.kind).toBe('shock'); expect(again.days.filter(d => !d.past && d.type === 'vo2').length).toBeGreaterThan(0); });
  expect(run(M, { shock: false }).weeks.some(x => x.kind === 'shock')).toBe(false);
  expect(run(M, { events: [race('2027-01-31', 'RACE_A'), { ...race('2027-02-28'), discipline: 'road' }] }).weeks.some(x => x.kind === 'shock')).toBe(false);
});
test('no concentrated block on a thin base', () => { expect(run(M, { wellness: [{ id: add(M, -1), ctl: 30, atl: 30 }] }).weeks.some(x => x.kind === 'shock')).toBe(false); });
test('the measured response changes the plan', () => {
  const n = (r) => run(M, { responder: r }); const lvl = (p) => p.weeks[0].days.find(d => d.level)?.level;
  expect(lvl(n({ intensity: 1 }))).toBe(lvl(n(null)) + 1); expect(n({ rest: 1 }).habits.perWeek).toBe(n(null).habits.perWeek - 1); expect(n({ volume: 1 }).weeks[1].load).toBeGreaterThanOrEqual(n({ volume: -1 }).weeks[1].load);
});
test('cyclo-cross keeps one proven method, nothing is drawn at random', () => {
  const w = run(M).weeks.filter(x => x.label === 'Cyclo-cross'); w.flatMap(x => x.days).filter(d => d.focus === 'vo2').forEach(d => { expect(d.family).toBe('ronnestad'); expect(d.reason).not.toMatch(/tirée/i); });
});
test('with the road season close, january already prepares it and there is no full stop', () => {
  const road = { ...race('2027-03-07'), discipline: 'road' }; const p = run(M, { events: [race('2027-01-31'), road] }).weeks;
  expect(p.filter(x => x.label === 'Cyclo-cross').some(x => x.days.some(d => d.focus === 'threshold'))).toBe(true);
  const long = p.filter(x => x.kind === 'load' && x.start < '2027-01-25').map(x => Math.max(...x.days.map(d => d.type === 'endurance' ? d.minutes : 0))); expect(long[long.length - 1]).toBeGreaterThanOrEqual(long[0]);
  const b = p.find(x => x.start === '2027-02-01'); expect(b.kind).toBe('light'); expect(b.why).toMatch(/relâche/); expect(b.planned).toBeGreaterThan(170);
  const far = run(M, { events: [race('2027-01-31'), { ...road, start_date_local: '2027-05-02T00:00:00' }] }).weeks.find(x => x.start === '2027-02-01'); expect(far.kind).toBe('break'); expect(far.planned).toBeLessThan(b.planned);
});
test('efforts on tired legs keep both the length and the efforts', () => {
  const w = pickWorkout('durability', 150, 'build', { family: 'durability', level: 1 }); expect(w.blocks.filter(b => /^Z[345]$/.test(b.zone)).length).toBeGreaterThan(1); expect(Math.abs(w.blocks.reduce((s, b) => s + b.durationMin, 0) - 150)).toBeLessThan(16);
});
test('in the cyclo-cross season the second session changes from week to week', () => {
  const w = run('2026-12-07').weeks.filter(x => x.kind === 'load' && x.label === 'Cyclo-cross').slice(0, 4).map(x => x.focus.join()); expect(new Set(w).size).toBeGreaterThan(1);
});
test('the weekly history keeps empty weeks and never counts a hidden ride as a rest week silently', () => {
  const h = weeklyHistory([{ type: 'Ride', start_date_local: '2026-12-01T10:00:00', moving_time: 7200, icu_training_load: 90, icu_weighted_avg_watts: 200, icu_zone_times: [{ id: 'Z2', secs: 6000 }, { id: 'SS', secs: 60 }] }, { source: 'STRAVA', start_date_local: '2026-12-15T10:00:00' }],
    { list: [{ id: 'r.2026-11-30.2026-12-06', secs: [5, 300], values: [900, 330] }] }, [{ id: '2026-12-02', restingHR: 50, ctl: 40 }], { oldest: '2026-11-30', newest: '2026-12-20' });
  expect(h).toHaveLength(3); expect(h[0]).toMatchObject({ week: '2026-11-30', hours: 2, load: 90, daysOff: 6, zones: { Z2: 100 }, best: { '5s': 900, '5m': 330 }, restingHr: 50, fitness: 40 }); expect(h[1].rides).toBe(0); expect(h[2].hidden).toBe(1);
});
test('replanned every week from what was ridden, the long ride keeps growing', () => {
  let acts = hist(M); const road = { ...race('2027-03-07'), discipline: 'road' }; const longs = [];
  acts = acts.map(a => (a.moving_time === 10800 && a.id > '2026-11-20' ? { ...a, moving_time: 6600 } : a));
  for (let w = 0; w < 5; w++) { const t = add(M, 7 * w); const p = autoPlan({ activities: acts, wellness: [{ id: add(t, -1), ctl: 60, atl: 58 }], events: [race('2027-01-31'), road], today: t, weeks: 1 }).weeks[0];
    longs.push([p.kind, Math.max(...p.days.map(d => (d.type === 'endurance' ? d.minutes : 0)))]);
    acts = [...acts, ...p.days.filter(d => d.minutes).map(d => ({ id: d.date, type: 'Ride', start_date_local: `${d.date}T10:00:00`, moving_time: d.minutes * 60, icu_training_load: d.tss, icu_intensity: 68, icu_weighted_avg_watts: 200 }))]; }
  const l = longs.slice(0, 4).filter(x => x[0] === 'load').map(x => x[1]); expect(l[l.length - 1]).toBeGreaterThanOrEqual(l[0] + 15); expect(Math.max(...l)).toBeLessThanOrEqual(l[0] + 75);
});
