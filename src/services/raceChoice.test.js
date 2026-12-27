import { chooseRaces, tiredness } from './raceChoice';
import { computeDay, buildOutlook, watchAhead, seasonPlan } from './dailyPlan';
const add = (k, n) => { const d = new Date(`${k}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const T = '2027-01-04'; // Monday
const R = (date, priority = 'B', name = `R${date.slice(5)}`) => ({ id: date, kind: 'race', name, priority, discipline: 'cx', start_date_local: `${date}T00:00:00` });
const go = (rows) => rows.map(r => (r.go ? '+' : '-')).join('');
const well = (o = {}, n = 40) => Array.from({ length: n }, (_, i) => ({ id: add(T, -i), ctl: 60, atl: 58, restingHR: 58, sleepSecs: 27000, ...(i < 2 ? o : {}) }));

test('nothing to hold back, the race is ridden', () => { expect(chooseRaces({ races: [R('2027-01-10')], today: T })[0]).toMatchObject({ go: true, by: 'app', reason: 'Bien placée dans ton plan.' }); });
test('the goal comes first, before and after', () => {
  const r = chooseRaces({ races: [R('2027-01-24'), R('2027-01-27'), R('2027-01-31', 'A', 'But'), R('2027-02-03')], today: T }); expect(go(r)).toBe('+-+-'); expect(r[1].reason).toMatch(/Trop près de But/); expect(r[3].reason).toMatch(/Juste après But/);
});
test('two races in a weekend: the important one stays', () => {
  expect(go(chooseRaces({ races: [R('2027-01-09', 'C'), R('2027-01-10', 'B')], today: T }))).toBe('-+'); expect(go(chooseRaces({ races: [R('2027-01-09'), R('2027-01-10')], today: T }))).toBe('+-');
});
test('never four weeks in a row, the least important gives way, ridden races count', () => {
  const s = ['2027-01-10', '2027-01-17', '2027-01-24', '2027-01-31', '2027-02-07', '2027-02-14'];
  expect(go(chooseRaces({ races: s.map(x => R(x)), today: T }))).toBe('+++-++'); expect(go(chooseRaces({ races: s.map((x, i) => R(x, i === 1 ? 'C' : 'B')), today: T }))).toBe('+-+++-');
  const past = ['2026-12-20', '2026-12-27', '2027-01-03']; const rode = past.map(d => ({ start_date_local: `${d}T14:00:00`, moving_time: 3000 }));
  expect(go(chooseRaces({ races: [...past, '2027-01-10'].map(x => R(x)), activities: rode, today: T }))).toBe('-'); expect(go(chooseRaces({ races: [...past, '2027-01-10'].map(x => R(x)), today: T }))).toBe('+');
  expect(go(chooseRaces({ races: s.slice(0, 4).map(x => R(x, 'A')), today: T }))).toBe('++++');
});
test('the last two days can cancel a race, not one far away, and never the goal on tiredness alone', () => {
  const tired = well({ ctl: 60, atl: 85, restingHR: 66 }); expect(tiredness({ wellness: tired, today: T }).signs).toHaveLength(2);
  const f = (d, p, o = {}) => chooseRaces({ races: [R(d, p)], wellness: tired, today: T, ...o })[0];
  expect(f('2027-01-05', 'B').go).toBe(false); expect(f('2027-01-05', 'B').reason).toMatch(/fatigue est haute.*pouls de repos est à 66, contre 58/); expect(f('2027-01-10', 'B').go).toBe(true);
  expect(f('2027-01-05', 'A')).toMatchObject({ go: true }); expect(f('2027-01-05', 'A').reason).toMatch(/prudemment/); expect(f('2027-01-05', 'A', { checkin: { sick: true } }).go).toBe(false);
  const one = well({ atl: 85 }); expect(chooseRaces({ races: [R('2027-01-05', 'C')], wellness: one, today: T })[0].go).toBe(false); expect(chooseRaces({ races: [R('2027-01-05', 'B')], wellness: one, today: T })[0].go).toBe(true);
});
test('the athlete has the last word', () => {
  const o = { races: [R('2027-01-09', 'C'), R('2027-01-10')], today: T }; expect(go(chooseRaces({ ...o, answers: { '2027-01-10': 'skip' } }))).toBe('+-');
  expect(chooseRaces({ ...o, answers: { '2027-01-09': 'run', '2027-01-10': 'run' } }).every(r => r.go && r.by === 'you')).toBe(true);
});
const hist = Array.from({ length: 119 }, (_, i) => add(T, -(i + 1))).flatMap(day => { const w = (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7; const m = { 1: 90, 2: 60, 3: 90, 5: 180, 6: 75 }[w]; return m ? [{ id: day, type: 'Ride', start_date_local: `${day}T10:00:00`, moving_time: m * 60, icu_training_load: m * 0.8, icu_intensity: 68, icu_weighted_avg_watts: 200 }] : []; });
test('a race left out becomes a training week, on every screen, and the season keeps its length', () => {
  const o = { activities: hist, wellness: well(), athlete: { icu_ftp: 300 }, today: T, season: {}, plannedEvents: [R('2027-01-10'), R('2027-01-17'), R('2027-01-24'), R('2027-01-31')], events: [] };
  const p = seasonPlan({ ...o, weeks: 6 }); expect(p.choices[3].go).toBe(false); expect(p.weeks[3].races).toHaveLength(0); expect(p.weeks[3].label).toBe('Cyclo-cross');
  const out = buildOutlook({ ...o, weeks: 4 }); expect(out[3].days[6].type).not.toBe('race'); expect(out[0].days[6].type).toBe('race');
  const day = { ...o, today: '2027-01-31', activities: [...hist, ...['2027-01-10', '2027-01-17', '2027-01-24'].map(d => ({ start_date_local: `${d}T14:00:00`, type: 'Ride', moving_time: 3000, icu_training_load: 60, icu_intensity: 90 }))] };
  expect(computeDay(day).cal.race).toBeNull(); expect(computeDay({ ...day, season: { raceAnswers: { '2027-01-31': 'run' } } }).cal.race).toBeTruthy(); expect(computeDay({ ...day, season: { mode: 'manual' } }).cal.race).toBeTruthy();
  expect(watchAhead(out, T, 6)['2027-01-10']).toBeUndefined();
});
