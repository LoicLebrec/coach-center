import { curveRanges, readPower, levelAt, powerGap, powerStory } from './powerReading';
import { personalTargets } from './targets';
import { autoPlan } from './autoPlan';
import { readTraining } from './personal';
const T = '2026-12-27'; const S = [5, 30, 60, 180, 300, 600, 1200, 3600];
const curve = (id, v) => ({ id, secs: S, values: v });
const base = [900, 600, 460, 345, 316, 295, 278, 240];
// Newest first, close to a real year: a thin last window, good minutes just before, one all-out test.
const list = (rows) => { const [, ...r] = curveRanges(T); return { list: [curve('1y', S.map((_, i) => Math.max(...rows.map(x => x[i])))), ...r.map((id, i) => curve(id, rows[i] || base))] }; };
const real = list([[993, 593, 425, 330, 315, 289, 277, 219], [877, 620, 516, 390, 362, 310, 284, 240], base, [1036, 640, 514, 370, 348, 325, 316, 260], [953, 683, 507, 440, 414, 332, 283, 250], base, base, base]);
const rides = (n, m, from = 1) => Array.from({ length: n }, (_, i) => { const d = new Date(Date.parse(`${T}T12:00:00Z`) - (from + (i % 40)) * 86400000).toISOString().slice(0, 10); return { id: d + i, type: 'Ride', start_date_local: `${d}T10:00:00`, moving_time: 4000, icu_training_load: 50, icu_intensity: 65, ...(i < m ? { icu_weighted_avg_watts: 200 } : {}) }; });

test('eight six-week windows and the year', () => { const r = curveRanges(T); expect(r).toHaveLength(9); expect(r[1]).toBe('r.2026-11-16.2026-12-27'); expect(r[2]).toBe('r.2026-10-05.2026-11-15'); });
test('each duration against its usual level, not against one record', () => {
  const r = readPower({ yearCurve: real, activities: rides(50, 50), weight: 74 }); const by = (s) => r.rows.find(x => x.secs === s);
  expect(by(5)).toMatchObject({ now: 993, usual: 900, state: 'up' }); expect(by(1200)).toMatchObject({ usual: 278, state: 'same' }); expect(by(300)).toMatchObject({ usual: 316, best: 414, state: 'same' }); expect(by(60).state).toBe('down');
  expect(by(300).series).toHaveLength(8); expect(by(300).bestFrom <= '2026-06-17' && by(300).bestTo >= '2026-06-17').toBe(true); expect(by(5).kg).toBeCloseTo(13.4, 1);
  const other = { list: real.list.map((c, i) => (i ? { ...c, id: `x${i}`, start_date_local: `${c.id.slice(2, 12)}T00:00:00` } : c)) }; expect(readPower({ yearCurve: other, activities: rides(50, 50) }).rows.map(x => x.usual)).toEqual(r.rows.map(x => x.usual));
  expect(readPower({ yearCurve: null })).toBeNull(); expect(readPower({ yearCurve: { list: [curve('1y', base)] } })).toBeNull();
});
test('without a power meter, no false alarm, and the weeks before count for the targets', () => {
  const thin = readPower({ yearCurve: real, activities: rides(50, 18) }); expect(thin.thin).toBe(true); expect(thin.rows.find(x => x.secs === 60).state).toBe('unknown'); expect(powerGap(thin).weakest).toBeNull();
  expect(levelAt(thin, 300)).toMatchObject({ old: true, from: 362 }); const full = readPower({ yearCurve: real, activities: rides(50, 50) }); expect(levelAt(full, 300)).toEqual({ watts: 315, old: false });
  const recentCurve = { list: [curve('42d', [993, 593, 425, 330, 315, 289, 277, 219])] }; const z = (reading) => personalTargets({ ftp: 310, eftp: 293, recentCurve, reading });
  expect(z(thin).zones.Z5[0]).toBeGreaterThan(z(full).zones.Z5[0]); expect(z(thin).zones.Z5[1]).toBeLessThanOrEqual(122); expect(z(thin).why).toMatch(/362 il y a 6 à 12 semaines/); expect(z(full)).toEqual(z(null));
});
test('a real gap steers the plan, a general drop does not', () => {
  const low = readPower({ yearCurve: list([[900, 600, 370, 345, 316, 295, 278, 240]]), activities: rides(50, 50) }); expect(powerGap(low).weakest.secs).toBe(60);
  const p = autoPlan({ activities: rides(50, 50), wellness: [{ id: '2026-12-26', ctl: 60, atl: 58 }], events: [], reading: low, today: T, weeks: 6 }); expect(p.weakest.secs).toBe(60);
  const all = readPower({ yearCurve: list([base.map(v => v * 0.88)]), activities: rides(50, 50) }); expect(powerGap(all)).toMatchObject({ weakest: null, general: true });
});
test('the story puts watts beside the load curve', () => {
  const thin = readPower({ yearCurve: real, activities: rides(50, 18) }); const s = powerStory(thin, { now: 60, peak: 91 }); expect(s[0]).toMatch(/perdu 31 points.*20 min tiennent : 277 W, contre 278/); expect(s.join(' ')).toMatch(/5 s à 993 W/); expect(s.join(' ')).toMatch(/18 de tes 50/); expect(s.join(' ')).toMatch(/414 W sur 5 min/);
  const wellness = Array.from({ length: 80 }, (_, i) => ({ id: new Date(Date.parse(`${T}T12:00:00Z`) - i * 86400000).toISOString().slice(0, 10), ctl: 60 + i * 0.4, atl: 58 }));
  expect(readTraining({ activities: rides(50, 18), wellness, reading: thin, today: T }).headline).toMatch(/watts longs tiennent/); expect(readTraining({ activities: rides(50, 18), wellness, today: T }).headline).toMatch(/sous ta meilleure/);
});
