import { autoPlan, readHabits } from './autoPlan';
import { readCourse, courseText } from './raceCourse';
import { feedbackFromRides, levelShifts } from './rideFeedbackRules';
import { computeDay, buildOutlook, watchAhead, watchWorkout } from './dailyPlan';

const T = '2026-12-28'; // Monday
const add = (k, n) => { const d = new Date(`${k}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const DAYS = { 1: 90, 2: 60, 3: 90, 5: 180, 6: 75 }; // Tue Wed Thu Sat Sun
const history = (scale = 1, map = DAYS) => Array.from({ length: 119 }, (_, i) => add(T, -(i + 1))).flatMap(day => {
  const w = (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7;
  return map[w] ? [{ id: day, type: 'Ride', start_date_local: `${day}T10:00:00`, moving_time: map[w] * 60, icu_training_load: Math.round(map[w] * 0.8 * scale), icu_intensity: 68, icu_weighted_avg_watts: 200 }] : [];
});
const wellness = Array.from({ length: 60 }, (_, i) => ({ id: add(T, -(i + 1)), ctl: 56, atl: 55 }));
const race = (date, name, o = {}) => ({ id: name, kind: 'race', name, start_date_local: `${date}T00:00:00`, discipline: 'cx', priority: 'B', ...o });
const power = [{ secs: 5, pct: 96, now: 990, best: 1036 }, { secs: 60, pct: 95, now: 425, best: 450 }, { secs: 300, pct: 76, now: 315, best: 414 }, { secs: 1200, pct: 94, now: 277, best: 295 }];
const plan = (o = {}) => autoPlan({ activities: history(), wellness, today: T, power, weeks: 10, ...o });
const HARD = ['vo2', 'threshold', 'anaerobic', 'sprint', 'race_sim', 'race', 'sweetspot'];

test('two riders with the same races get different weeks', () => {
  const a = plan(); const b = plan({ activities: history(0.5, { 0: 60, 2: 60, 4: 60, 6: 90 }), wellness: wellness.map(w => ({ ...w, ctl: 22 })) });
  expect(b.weeks[0].load).toBeLessThan(a.weeks[0].load * 0.6);
  expect(a.weeks[0].days[0].type).toBe('rest'); expect(b.weeks[0].days[1].type).toBe('rest');
  expect(readHabits(history(), T).perWeek).toBe(5);
});
test('load rises gently from what is really done', () => {
  const p = plan(); expect(p.weeks[0].load).toBeLessThanOrEqual(p.habits.recent * 1.1 + 1);
  p.weeks.forEach((w, i) => { if (i && w.kind === 'load' && p.weeks[i - 1].kind === 'load') expect(w.load).toBeLessThanOrEqual(p.weeks[i - 1].load * 1.11); });
});
test('hard days are never next to each other nor to a race', () => {
  [[], [race('2027-01-10', 'R1'), race('2027-01-17', 'R2'), race('2027-01-31', 'R3', { priority: 'A' })]].forEach(events => {
    // The concentrated block is the one exception, on purpose.
    const days = plan({ events, shock: false }).weeks.flatMap(w => w.days);
    days.forEach((d, i) => { if (HARD.includes(d.type) && days[i + 1]) expect(HARD).not.toContain(days[i + 1].type); });
  });
});
test('races shape the season: openers, easy week before the goal, break, then road', () => {
  const p = plan({ events: [race('2027-01-31', 'But', { priority: 'A' })] }); const wk = p.weeks.find(w => w.races.length);
  expect(wk.kind).toBe('race'); expect(wk.days[5].type).toBe('openers'); expect(wk.load).toBeLessThan(p.weeks[p.weeks.indexOf(wk) - 1].load);
  expect(p.weeks[p.weeks.indexOf(wk) + 1]).toMatchObject({ kind: 'light', label: 'Coupure' }); expect(p.weeks[p.weeks.indexOf(wk) + 2].label).toBe('Construction');
});
test('it says what it assumes when no race is known', () => {
  const past = [race('2026-12-13', 'cx Pringy')];
  expect(plan({ events: past }).assumptions.join()).toMatch(/fin de saison le 31 janvier/);
  expect(plan({ events: past }).weeks[0].label).toBe('Cyclo-cross');
});
test('works on the weak point, or on what the race course asks', () => {
  expect(plan({ events: [race('2027-01-31', 'R')] }).weeks[0].days.some(d => d.type === 'vo2')).toBe(true);
  const c = plan({ events: [race('2027-01-24', 'R', { raceProfile: { demand: 'threshold' } })] }).weeks[0].days.find(d => d.type === 'threshold');
  expect(c.reason).toMatch(/parcours de R/);
});
test('time available is respected', () => {
  const p = plan({ availability: { '2026-12-29': { off: true }, '2026-12-31': { minutes: 50 } } }).weeks[0].days;
  expect(p[1]).toMatchObject({ type: 'rest', unavailable: true }); expect(p[3].minutes).toBeLessThanOrEqual(50);
});
test('a new rider with no data gets a careful plan, not a crash', () => {
  const p = autoPlan({ today: T, weeks: 3 }); expect(p.weeks[0].load).toBeLessThan(320); expect(p.assumptions.join()).toMatch(/Moins de 3 semaines/);
});
test('the plan reaches the session, its reason and the watch', () => {
  const o = { activities: history(), wellness, athlete: { icu_ftp: 300 }, today: '2026-12-29', season: {}, events: [race('2027-01-31', 'R')],
    recentCurve: { list: [{ id: '42d', secs: [5, 60, 300, 1200], values: [990, 425, 315, 277] }] }, yearCurve: { list: [{ id: '1y', secs: [5, 60, 300, 1200], values: [1036, 450, 414, 295] }] } };
  const d = computeDay(o); expect(d.plan.load).toBeGreaterThan(200); expect(d.cycle).toBeNull(); expect(d.base.reason).toBeTruthy(); expect(watchWorkout(d).description).toContain(d.base.reason);
  const out = buildOutlook({ ...o, weeks: 2 }); const ahead = watchAhead(out, o.today);
  expect(Object.keys(ahead)).toHaveLength(6);
  expect(out.flatMap(w => w.days).find(x => x.type === 'vo2').reason).toMatch(/315 W ces 6 dernières semaines, contre 414 W/);
});
const gpx = (elev, stepM = 20) => `<gpx><trk><trkseg>${elev.map((e, i) => `<trkpt lat="${(48 + (i * stepM) / 111195).toFixed(7)}" lon="2.0"><ele>${e}</ele></trkpt>`).join('')}</trkseg></trk></gpx>`;
test('a GPX tells how long the climbs last', () => {
  const up = Array.from({ length: 51 }, (_, i) => i * 1.2); const down = [...up].reverse(); const flat = Array(50).fill(0);
  const c = readCourse(gpx([...flat, ...up, ...down, ...flat, ...up, ...down]), { ftp: 300, weight: 74 });
  expect(c.climbs).toBe(2); expect(c.up).toBeGreaterThan(105); expect(c.up).toBeLessThan(125); expect(c.demand).toBe('vo2');
  expect(c.typical).toBeGreaterThan(120); expect(c.typical).toBeLessThan(260);
  expect(readCourse(gpx([...flat, ...flat])).demand).toBeNull(); expect(courseText(readCourse(gpx([...flat, ...flat])))).toMatch(/sans vraie montée/);
  expect(() => readCourse('<html>')).toThrow(/tracé lisible/);
  expect(readCourse(gpx([...flat, ...up, ...down]), { laps: 8 }).climbs).toBe(8);
});
test('sessions not held lower the level without being asked', () => {
  const rx = { type: 'vo2', family: 'ronnestad', level: 3, blocks: [{ zone: 'Z5', durationMin: 10 }] };
  const a = (secs) => [{ start_date_local: '2026-12-20T10:00:00', icu_zone_times: [{ id: 'Z5', secs }] }];
  expect(levelShifts(feedbackFromRides({ '2026-12-20': rx }, a(300)))).toEqual({ ronnestad: -1 });
  expect(levelShifts(feedbackFromRides({ '2026-12-20': rx }, a(590)))).toEqual({});
  expect(feedbackFromRides({ '2026-12-20': rx }, a(60))).toEqual({});
});
