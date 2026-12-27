import { readSleep, hoursText } from './sleep';
import { computeDay, watchWorkout, DEFAULT_CHECKIN } from './dailyPlan';

const add = (k, n) => { const d = new Date(`${k}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const T = '2026-12-28';
const well = (T0, nights) => Array.from({ length: 60 }, (_, i) => ({ id: add(T0, -i), ctl: 60, atl: 58, restingHR: 58, ...(nights[i] === null ? {} : { sleepSecs: (nights[i] ?? 7.5) * 3600 }) }));

test('short nights count against the usual night, long ones never push', () => {
  expect(readSleep(well(T, []), T)).toMatchObject({ delta: 0, usual: 7.5 });
  expect(readSleep(well(T, [5.5]), T)).toMatchObject({ delta: -14 }); expect(readSleep(well(T, [5.5]), T).reason).toBe('Nuit courte : 5 h 30, contre 7 h 30 d’habitude');
  expect(readSleep(well(T, [5.5, 5.8]), T).delta).toBe(-28); expect(readSleep(well(T, [4]), T).delta).toBe(-28);
  expect(readSleep(well(T, [10]), T).delta).toBe(0); expect(readSleep(well(T, [null, 5, 5]), T).delta).toBe(0);
  expect(readSleep(well(T, Array(60).fill(6)), T).delta).toBe(0); expect(readSleep([], T)).toMatchObject({ night: null, mean: null, delta: 0 });
  expect(hoursText(7)).toBe('7 h');
});
const hist = (T0) => Array.from({ length: 119 }, (_, i) => add(T0, -(i + 1))).flatMap(day => { const w = (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7; const m = { 1: 90, 2: 60, 3: 90, 5: 180, 6: 75 }[w]; return m ? [{ id: day, type: 'Ride', start_date_local: `${day}T10:00:00`, moving_time: m * 60, icu_training_load: m * 0.8, icu_intensity: 68, icu_weighted_avg_watts: 200 }] : []; });
const run = (today, nights, o = {}) => computeDay({ activities: hist(today), wellness: well(today, nights), athlete: { icu_ftp: 300 }, today, season: {}, events: [{ category: 'RACE_B', name: 'R', discipline: 'cx', start_date_local: '2027-01-31T00:00:00' }], ...o });
const hardDay = [0, 1, 2, 3, 4, 5, 6].map(n => add(T, n)).find(d => ['vo2', 'sprint', 'anaerobic'].includes(run(d, []).adapted?.trainingType));
test('the session follows the night, the athlete keeps the last word', () => {
  const normal = run(hardDay, []); expect(normal.readiness.level).toBe('go');
  const one = run(hardDay, [5.5]); expect(one.readiness.level).toBe('adjust'); expect(one.adapted.trainingType).toBe(normal.adapted.trainingType); expect(watchWorkout(one).description).toMatch(/Nuit courte : 5 h 30/);
  const two = run(hardDay, [5.5, 5]); expect(two.readiness.level).toBe('downgrade'); expect(two.adapted.trainingType).toBe('endurance');
  expect(run(hardDay, [5.5, 5], { checkin: { ...DEFAULT_CHECKIN, sleep: 'good' } }).readiness.level).toBe('go');
  expect(run(hardDay, [5.5], { checkin: { ...DEFAULT_CHECKIN, sleep: 'bad' } }).readiness.score).toBe(run(hardDay, [], { checkin: { ...DEFAULT_CHECKIN, sleep: 'bad' } }).readiness.score);
});
test('the hard session removed after bad nights comes back later in the week', () => {
  const next = add(hardDay, 1); const rode = [...hist(hardDay), { id: 'e', type: 'Ride', start_date_local: `${hardDay}T10:00:00`, moving_time: 3600, icu_training_load: 45, icu_intensity: 62, icu_weighted_avg_watts: 180 }];
  const week = run(next, [], { activities: rode }).week; expect(week.filter(d => d.date >= next && ['vo2', 'sprint', 'anaerobic', 'race_sim'].includes(d.type)).length).toBeGreaterThanOrEqual(1);
});
