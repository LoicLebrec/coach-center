import { readTraining, compareRide, powerNow, addDays, mondayOf } from './personal';

const T = '2026-12-27';
const ride = (n, o = {}) => ({ id: `r${n}`, type: 'Ride', start_date_local: `${addDays(T, -n)}T10:00:00`, moving_time: 3600, icu_training_load: 60, icu_intensity: 70, icu_weighted_avg_watts: 200, average_heartrate: 140, icu_zone_times: [{ id: 'Z2', secs: 3300 }, { id: 'Z4', secs: 300 }], ...o });
const well = Array.from({ length: 90 }, (_, n) => ({ id: addDays(T, -n), ctl: 59 + n / 3, atl: 55, restingHR: 56 }));
const curves = { list: [{ id: '42d', secs: [5, 60, 300, 1200], values: [993, 425, 315, 277] }, { id: '1y', secs: [5, 60, 300, 1200], values: [1036, 516, 414, 316] }] };

test('weeks start on Monday', () => { expect(mondayOf('2026-12-27')).toBe('2026-12-21'); expect(mondayOf('2026-12-21')).toBe('2026-12-21'); });
test('finds the weakest duration against the athlete’s own year', () => {
  expect(powerNow(curves).map(p => p.pct)).toEqual([96, 82, 76, 88]);
  expect(readTraining({ curves, wellness: well, activities: [], today: T }).weakest.secs).toBe(300);
});
test('fitness is compared with the own 90-day best, load target follows from fitness', () => {
  const r = readTraining({ wellness: well, activities: [1, 3, 5, 8, 10].map(n => ride(n)), curves, today: T });
  expect(r.fitness).toMatchObject({ now: 59, form: 4 });
  expect(r.hold).toBe(413); expect(r.todo[0].title).toContain('410');
});
test('future rides are ignored and empty data does not crash', () => {
  expect(readTraining({ activities: [ride(-2)], today: T }).now.rides).toBe(0);
  expect(readTraining({ today: T }).headline).toBeNull();
});
test('a ride is compared with similar own rides only', () => {
  const past = Array.from({ length: 12 }, (_, i) => ride(i + 2));
  const c = compareRide(ride(0, { icu_weighted_avg_watts: 220 }), past);
  expect(c.lines.find(l => /pouls/.test(l.label)).text).toContain('+10 %');
  expect(compareRide(ride(0, { icu_weighted_avg_watts: null }), past).lines.some(l => /Pas de puissance/.test(l.text))).toBe(true);
  expect(compareRide(ride(0), []).lines.some(l => /pouls/.test(l.label))).toBe(false);
});
