import { computeDay, buildSnapshot, watchWorkout, blocksFromText, restoreEvents, withClaudeBlocks, groupSets, sessionText } from './dailyPlan';
import { personalTargets } from './targets';
import { LIBRARY_WORKOUTS } from '../data/workoutLibrary';
import { sessionText as text } from './workoutText';

const T = '2026-12-29';
const athlete = { icu_ftp: 310, icu_weight: 74 };
const curve = { list: [{ id: '42d', secs: [5, 60, 300, 1200], values: [993, 425, 315, 277] }] };
const wellness = Array.from({ length: 30 }, (_, n) => { const d = new Date(`${T}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - n); return { id: d.toISOString().slice(0, 10), ctl: 59, atl: 52 }; });
const activities = [{ id: 1, type: 'Ride', start_date_local: '2026-12-24T10:00:00', moving_time: 7200, icu_eftp: 293, icu_training_load: 80, icu_intensity: 68 }];
const DESC = 'La séance clé.\n\n- Échauffement 20m 50-68%\n\n10x\n- Fort 30s 101-106%\n- Facile 15s 50%\n\n- Facile 4m 50%\n\n10x\n- Fort 30s 101-106%\n- Facile 15s 50%\n\n- Retour au calme 12m 45-55%';
const ev = { id: 7, category: 'WORKOUT', type: 'Ride', name: 'Trente-quinze, deux séries', start_date_local: `${T}T00:00:00`, description: DESC };
const day = (o = {}) => computeDay({ wellness, activities, athlete, events: [ev], season: {}, today: T, recentCurve: curve, ...o });

test('a planned session keeps its own watts on the widget and the watch', () => {
  const d = day();
  expect(d.changes).toEqual([]);
  expect(buildSnapshot(d, { ftp: 310 }).session.lines).toContain('10×30 s 313-329 W / 15 s facile');
  expect(watchWorkout(d).description).toContain('10x\n- Fort 30s 101-106%');
  expect(withClaudeBlocks(ev).trainingType).toBe('threshold');
});
test('less time gives a shorter session, and the same one on both', () => {
  const d = day({ availability: { [T]: { minutes: 35 } } }); const w = watchWorkout(d);
  expect(w.moving_time / 60).toBeLessThanOrEqual(35); expect(w.moving_time / 60).toBeGreaterThan(25);
  expect(d.changes.join()).toMatch(/→/); expect(w.description).toContain('Fort 30s 101-106%');
  expect(buildSnapshot(d, { ftp: 310 }).session.minutes).toBe(Math.round(w.moving_time / 60));
});
test('the day is computed from the original, never from what was sent', () => {
  const sent = { ...ev, name: 'court', description: '- Facile 20m 50%' };
  const [e] = restoreEvents([sent], [{ eventId: '7', kind: 'claude', type: 'vo2', base: { name: ev.name, description: DESC } }]);
  expect(e.name).toBe(ev.name); expect(e._sent.name).toBe('court');
  expect(day({ events: [e] }).adapted.blocks).toHaveLength(43);
  expect(day({ events: restoreEvents([ev], [{ eventId: '7', kind: 'auto' }]) }).cal.planned).toBeNull();
});
test('targets follow what the athlete has done lately', () => {
  const { zones, why } = personalTargets({ ftp: 310, eftp: 293, recentCurve: curve });
  expect(zones.Z2).toEqual([53, 71]); expect(zones.Z5).toEqual([100, 107]); expect(zones.Z6).toEqual([117, 130]);
  expect(why).toContain('315 W');
  expect(personalTargets({ ftp: 310 }).zones.Z5).toEqual([106, 120]);
});
test('every library ride becomes valid workout text with the same length', () => {
  const rides = LIBRARY_WORKOUTS.filter(w => (w.type || 'Ride') === 'Ride' && w.kind !== 'race' && w.blocks?.length);
  expect(rides.length).toBeGreaterThan(50);
  rides.forEach(w => {
    const back = blocksFromText(text(w.blocks, w.objective)); const sum = (l) => l.reduce((s, b) => s + Number(b.durationMin), 0);
    expect(back).toHaveLength(w.blocks.length); expect(sum(back)).toBeCloseTo(sum(w.blocks), 0);
  });
});
test('three-step sets stay together', () => {
  const b = blocksFromText('6x\n- Départ 15s 170%\n- Allure course 2m 97-103%\n- Facile 3m 45-52%');
  expect(groupSets(b)).toHaveLength(1); expect(sessionText(b)).toContain('6x\n- Départ 15s 170%');
});
test('no effort is ever called a rest', () => {
  LIBRARY_WORKOUTS.filter(w => (w.type || 'Ride') === 'Ride' && w.blocks?.length).forEach(w => blocksFromText(text(w.blocks)).forEach(b => { if (/^Z[4-7]$/.test(b.zone)) expect(b.label).not.toMatch(/récup/i); }));
});
