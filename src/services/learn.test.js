import { weeklyHistory } from './responderProfile';
import { trialArm, TRIAL, armOf, trialSessions, readTrial, readSignals, rng, secsNearMax } from './learn';
import { autoPlan } from './autoPlan';
import { pickWorkout } from './periodization';
import { sessionText } from './workoutText';
import { blocksFromText, computeDay, buildOutlook, watchAhead } from './dailyPlan';

const add = (k, n) => { const d = new Date(`${k}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const M = '2026-12-28';
const blocksOf = (family, level = 2) => blocksFromText(sessionText(pickWorkout('vo2', 75, 'build', { family, level }).blocks.map(b => ({ ...b, pct: b.pct || { Z1: [45, 55], Z2: [60, 70], Z5: [104, 110], Z6: [125, 135] }[b.zone] })), ''));
const ride = (day, nearMin, o = {}) => ({ id: day, type: 'Ride', start_date_local: `${day}T10:00:00`, moving_time: 4800, athlete_max_hr: 201, icu_hr_zones: [150, 165, 172, 181, 190, 201], icu_hr_zone_times: [2000, 900, 600, 300, nearMin * 60 / 2, nearMin * 60 / 2], icu_zone_times: [{ id: 'Z5', secs: 1500 }], ...o });
const ev = (day, family) => ({ start_date_local: `${day}T07:00:00`, workoutBlocks: blocksOf(family) });

test('each pair of weeks holds both methods, in an order that varies', () => {
  const first = [];
  for (let p = 0; p < 40; p++) { const m = add('2024-01-01', 14 * p); const x = trialArm(m); first.push(x); expect(new Set([x, trialArm(add(m, 7))]).size).toBe(2); }
  const a = first.filter(f => f === TRIAL.a.family).length; expect(a).toBeGreaterThan(10); expect(a).toBeLessThan(30);
});
test('the method is recognised from the steps written in the calendar, at every level', () => {
  [1, 2, 3].forEach(l => { expect(armOf(blocksOf('ronnestad', l))).toBe('a'); expect(armOf(blocksOf('vo2-faststart', l))).toBe('b'); });
  expect(armOf(blocksOf('vo2-long'))).toBeNull(); expect(armOf([])).toBeNull();
});
test('time near max heart rate needs a zone boundary near 90 %', () => {
  expect(secsNearMax(ride(M, 10), 201)).toBe(600);
  expect(secsNearMax({ ...ride(M, 10), icu_hr_zones: [120, 140, 150, 160, 170, 201] }, 201)).toBeNull(); expect(secsNearMax({}, 201)).toBeNull();
});
test('only sessions really ridden count, and not the concentrated block', () => {
  const s = trialSessions([ev('2026-12-01', 'ronnestad'), ev('2026-12-08', 'vo2-faststart'), ev('2026-12-15', 'ronnestad'), ev('2026-12-22', 'ronnestad'), ev('2026-12-23', 'ronnestad'), ev('2026-12-30', 'ronnestad')],
    [ride('2026-12-01', 12), ride('2026-12-08', 8), ride('2026-12-15', 9, { icu_zone_times: [{ id: 'Z2', secs: 4000 }] }), ride('2026-12-22', 12), ride('2026-12-23', 12), ride('2026-12-30', 12)], M);
  expect(s.map(x => x.day + x.arm)).toEqual(['2026-12-01a', '2026-12-08b']); expect(s[0].share).toBeGreaterThan(0.3);
});
test('no winner on thin or mixed evidence, a winner when it is clear', () => {
  const S = (a, b) => [...a.map(share => ({ arm: 'a', share })), ...b.map(share => ({ arm: 'b', share }))];
  expect(readTrial(S([0.6], [0.2])).winner).toBeNull(); expect(readTrial(S([0.6, 0.6, 0.6], [0.2, 0.2, 0.2])).winner).toBeNull();
  expect(readTrial(S([0.5, 0.3, 0.45, 0.35], [0.4, 0.38, 0.42, 0.33])).winner).toBeNull();
  expect(readTrial(S([0.6, 0.55, 0.62, 0.58], [0.3, 0.35, 0.28, 0.31])).winner).toBe('a'); expect(readTrial(S([0.3, 0.35, 0.28, 0.31], [0.6, 0.55, 0.62, 0.58])).winner).toBe('b');
});
test('false winners stay rare when both methods are equal', () => {
  const r = rng(5); const g = () => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r()); let wins = 0;
  for (let i = 0; i < 2000; i++) if (readTrial(['a', 'b'].flatMap(arm => Array.from({ length: 6 }, () => ({ arm, share: 0.4 + 0.1 * g() })))).winner) wins++;
  expect(wins / 2000).toBeLessThan(0.08);
});
test('after a result the better method leads, the other still comes back', () => {
  const w = Array.from({ length: 200 }, (_, i) => trialArm(add('2024-01-01', 7 * i), { winner: 'b' })).filter(f => f === TRIAL.b.family).length; expect(w).toBeGreaterThan(140); expect(w).toBeLessThan(185);
});
test('signals recover a known effect and stay silent without data', () => {
  expect(readSignals({ today: M }).ready).toBe(false); const r = rng(3); const wellness = []; const activities = [];
  for (let i = 1; i <= 90; i++) { const day = add(M, -i); const form = (r() - 0.5) * 40; wellness.push({ id: add(day, -1), ctl: 60 + form, atl: 60 });
    activities.push({ start_date_local: `${day}T10:00:00`, moving_time: 5400, icu_intensity: 70, average_heartrate: 140, icu_weighted_avg_watts: 200 * Math.exp(0.02 * form / 10 - 0.0004 * i + (r() - 0.5) * 0.04) }); }
  const s = readSignals({ activities, wellness, today: M }); expect(s.form.v).toBeGreaterThan(1.4); expect(s.form.v).toBeLessThan(2.6); expect(s.form.lo).toBeGreaterThan(0); expect(s.trend.v).toBeGreaterThan(2.5);
});

/* the plan */
const hist = (T) => Array.from({ length: 119 }, (_, i) => add(T, -(i + 1))).flatMap(day => { const w = (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7; const m = { 1: 90, 2: 60, 3: 90, 5: 180, 6: 75 }[w]; return m ? [{ id: day, type: 'Ride', start_date_local: `${day}T10:00:00`, moving_time: m * 60, icu_training_load: m * 0.8, icu_intensity: 68, icu_weighted_avg_watts: 200 }] : []; });
const race = (date, c = 'RACE_B') => ({ id: date, category: c, name: `R${date}`, discipline: 'cx', start_date_local: `${date}T00:00:00` });
const run = (T, o = {}) => autoPlan({ activities: hist(T), wellness: Array.from({ length: 60 }, (_, i) => ({ id: add(T, -(i + 1)), ctl: 60, atl: 58 })), events: [race('2027-01-31', 'RACE_A')], today: T, weeks: 10, ...o });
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
test('the trial reaches the session and the watch', () => {
  const T = M; const o = { activities: hist(T), wellness: [{ id: add(T, -1), ctl: 60, atl: 58 }], athlete: { icu_ftp: 300 }, today: T, season: {}, events: [race('2027-01-31')] };
  const vo2 = buildOutlook({ ...o, weeks: 2 }).flatMap(w => w.days).find(d => d.type === 'vo2'); expect(vo2.reason).toMatch(/Tirée au sort/); expect(armOf(vo2.blocks)).toBeTruthy();
  const sent = watchAhead(buildOutlook({ ...o, weeks: 2 }), T, 13)[vo2.date]; expect(armOf(blocksFromText(sent.description))).toBe(armOf(vo2.blocks)); expect(computeDay(o).plan).toBeTruthy();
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
