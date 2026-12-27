/**
 * What the athlete's own data can say about how they respond, and how sure it is.
 *
 * 1. Trial: past rides are not an experiment (hard sessions are done on good days), so the app runs
 *    one. Two ways to train VO2max alternate in pairs of weeks, order drawn at random. Outcome of a
 *    session: share of the main set spent at 90 % of max heart rate or more, a stand-in for time
 *    near VO2max (Odden 2024 links the latter to gains; heart rate only approximates it).
 * 2. Signals: does the form score go with this athlete's power at a given pulse, and is that power
 *    moving? Regression with a bootstrap interval. Shown, never used to steer the plan: tiredness can
 *    also lower the pulse, so the reading is ambiguous.
 *
 * Pure and deterministic: the same data gives the same answer on the phone and on the server.
 */
import { num } from './number';

const dayOf = (a) => String(a?.start_date_local || '').slice(0, 10);
const sum = (xs) => xs.reduce((s, x) => s + x, 0);
const mean = (xs) => sum(xs) / xs.length;
const sd = (xs) => { const m = mean(xs); return Math.sqrt(sum(xs.map(x => (x - m) ** 2)) / Math.max(1, xs.length - 1)); };

export function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const normalCdf = (z) => { const t = 1 / (1 + 0.2316419 * Math.abs(z)); const p = 1 - Math.exp(-z * z / 2) / 2.5066283 * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); return z >= 0 ? p : 1 - p; };

/* ───────────── the trial ───────────── */

export const TRIAL = {
  a: { family: 'ronnestad', label: '30 s fort / 15 s facile' },
  b: { family: 'vo2-faststart', label: '4 min avec départ rapide' },
  minPairs: 4,
};
const weekNo = (monday) => Math.round((Date.parse(`${monday}T00:00:00Z`) - Date.UTC(2024, 0, 1)) / (7 * 86400000));

/** Family for the VO2max session of a week. `trial` = readTrial() once there is a result. */
export function trialArm(monday, trial = null) {
  const w = weekNo(monday); const pair = Math.floor(w / 2);
  // After a clear result the better one takes over, the other still comes back once in five: people change.
  if (trial?.winner) return rng(pair * 7919 + w)() < 0.8 ? TRIAL[trial.winner].family : TRIAL[trial.winner === 'a' ? 'b' : 'a'].family;
  const aFirst = rng(pair * 2654435761 + 11)() < 0.5;
  return (w % 2 === 0) === aFirst ? TRIAL.a.family : TRIAL.b.family;
}

/** Seconds at 90 % of max heart rate or more, from the zones Intervals.icu stores with the ride. */
export function secsNearMax(a, maxHr) {
  const t = a?.icu_hr_zone_times; const top = a?.icu_hr_zones;
  if (!maxHr || !Array.isArray(t) || !Array.isArray(top) || top.length < 4) return null;
  // Zones are only usable when a boundary sits near 90 %.
  const from = top.findIndex(b => Math.abs(b / maxHr - 0.9) <= 0.025);
  return from < 0 ? null : sum(t.slice(from + 1).map(x => num(x) || 0));
}

/** Which of the two methods a structured session is, from its steps: names can change, steps can't lie. */
export function armOf(blocks = []) {
  const hard = blocks.filter(b => /^Z[4-7]$/.test(b.zone)); const near = (x, y) => Math.abs((Number(x) || 0) - y) < 0.05;
  if (hard.length >= 8 && hard.every(b => near(b.durationMin, 0.5)) && blocks.filter(b => near(b.durationMin, 0.25)).length >= hard.length - 4) return 'a';
  const starts = blocks.filter((b, i) => near(b.durationMin, 1) && /^Z[5-7]$/.test(b.zone) && /^Z[45]$/.test(blocks[i + 1]?.zone) && blocks[i + 1].durationMin >= 2);
  return starts.length >= 2 && hard.length === starts.length * 2 ? 'b' : null;
}

/**
 * Trial sessions really ridden. events: the sessions this app wrote in the calendar ({ start_date_local,
 * workoutBlocks }). Reading them there gives the same answer on every device and on the server.
 */
export function trialSessions(events = [], activities = [], today = '9999') {
  const all = events.filter(e => dayOf(e) < today).map(e => ({ day: dayOf(e), blocks: e.workoutBlocks || [], arm: armOf(e.workoutBlocks) })).filter(e => e.arm);
  const week = (d) => Math.floor((Date.parse(`${d}T00:00:00Z`) - Date.UTC(2024, 0, 1)) / (7 * 86400000));
  const out = [];
  for (const { day, blocks, arm } of all) {
    // Several in one week is the concentrated block: tired legs, not a fair comparison.
    if (all.filter(x => week(x.day) === week(day)).length > 1) continue;
    const work = blocks.map((b, i) => (/^Z[4-7]$/.test(b.zone) ? i : -1)).filter(i => i >= 0);
    const main = sum(blocks.slice(work[0], work[work.length - 1] + 1).map(b => Number(b.durationMin) || 0));
    const planned = sum(blocks.map(b => Number(b.durationMin) || 0)); const goal = sum(work.map(i => Number(blocks[i].durationMin) || 0));
    const reads = activities.filter(a => dayOf(a) === day && (num(a.moving_time) || 0) >= planned * 60 * 0.7).map(a => {
      const near = secsNearMax(a, num(a.athlete_max_hr)); if (near == null) return null;
      // Another ride than the one planned would credit the wrong method.
      const z = Array.isArray(a.icu_zone_times) && a.icu_zone_times.length ? sum(a.icu_zone_times.filter(x => /^Z[4-7]$/i.test(String(x.id))).map(x => num(x.secs) || 0)) : null;
      return z != null && z / 60 < goal * 0.5 ? null : near;
    }).filter(x => x != null);
    if (reads.length) out.push({ day, arm, share: Math.min(1, Math.max(...reads) / 60 / main), minutes: Math.round(Math.max(...reads) / 60) });
  }
  return out.sort((x, y) => x.day.localeCompare(y.day));
}

/** Everything learned that the plan uses. */
export const learnFrom = ({ events = [], activities = [], today }) => ({ trial: readTrial(trialSessions(events, activities, today)) });

/** Bayesian comparison of the two arms. Prior: short intervals slightly ahead, as in lab studies, with room to be wrong. */
export function readTrial(sessions = []) {
  const a = sessions.filter(s => s.arm === 'a').map(s => s.share); const b = sessions.filter(s => s.arm === 'b').map(s => s.share);
  const n = Math.min(a.length, b.length);
  if (n < 2) return { n: [a.length, b.length], pairs: n, winner: null, pA: null };
  // Read after every session, so the bar is high: with two equal methods a winner is named in about 1 case in 9 over 8 pairs (simulated).
  const s = Math.max(0.08, Math.sqrt((sd(a) ** 2 + sd(b) ** 2) / 2));
  const v = s * s * (1 / a.length + 1 / b.length); const prior = { m: 0.02, v: 0.1 ** 2 };
  const post = 1 / (1 / v + 1 / prior.v); const m = post * ((mean(a) - mean(b)) / v + prior.m / prior.v);
  const pA = normalCdf(m / Math.sqrt(post));
  return {
    n: [a.length, b.length], pairs: n, means: [mean(a), mean(b)], diff: m, ci: [m - 1.645 * Math.sqrt(post), m + 1.645 * Math.sqrt(post)], pA,
    winner: n >= TRIAL.minPairs ? (pA >= 0.97 ? 'a' : pA <= 0.03 ? 'b' : null) : null,
  };
}

/* ───────────── signals in the past rides ───────────── */

function ols(X, y) {
  const k = X[0].length;
  const M = Array.from({ length: k }, (_, i) => [...Array.from({ length: k }, (_, j) => sum(X.map(r => r[i] * r[j])) + (i === j ? 1e-9 : 0)), sum(X.map((r, t) => r[i] * y[t]))]);
  for (let c = 0; c < k; c++) {
    let p = c; for (let r = c + 1; r < k; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]]; if (Math.abs(M[c][c]) < 1e-12) return null;
    for (let r = 0; r < k; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let j = c; j <= k; j++) M[r][j] -= f * M[c][j]; }
  }
  return M.map((r, i) => r[k] / r[i]);
}

/** Power at a given pulse, explained by intensity, date, temperature (when known) and form the day before. */
export function readSignals({ activities = [], wellness = [], today }) {
  const form = new Map(wellness.map(w => [w.id, (num(w.icu_ctl ?? w.ctl) ?? NaN) - (num(w.icu_atl ?? w.atl) ?? NaN)]));
  const prev = (d) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() - 1); return x.toISOString().slice(0, 10); };
  const rows = activities.map(a => {
    const w = num(a.icu_weighted_avg_watts) ?? num(a.icu_normalized_watts); const h = num(a.average_heartrate); let f = num(a.icu_intensity); if (f > 3) f /= 100;
    const tsb = form.get(prev(dayOf(a)));
    return w && h > 90 && f > 0.5 && (num(a.moving_time) || 0) >= 2400 && Number.isFinite(tsb) && dayOf(a) < today
      ? { y: Math.log(w / h), f: Math.log(f), t: (Date.parse(dayOf(a)) - Date.parse(today)) / 8640000000, tsb: tsb / 10, temp: num(a.average_temp) } : null;
  }).filter(Boolean);
  if (rows.length < 30) return { n: rows.length, ready: false };
  const hot = rows.filter(r => r.temp != null).length >= rows.length * 0.8;
  const use = hot ? rows.filter(r => r.temp != null) : rows;
  const X = use.map(r => [1, r.f, r.t, r.tsb, ...(hot ? [r.temp / 10] : [])]); const y = use.map(r => r.y);
  const b = ols(X, y); if (!b) return { n: use.length, ready: false };
  const rand = rng(20240101 + use.length); const draws = [];
  for (let i = 0; i < 400; i++) { const id = use.map(() => Math.floor(rand() * use.length)); const c = ols(id.map(k => X[k]), id.map(k => y[k])); if (c) draws.push(c); }
  const est = (k) => { const s = draws.map(d => d[k]).sort((p, q) => p - q); return { v: b[k] * 100, lo: s[Math.floor(s.length * 0.05)] * 100, hi: s[Math.floor(s.length * 0.95)] * 100 }; };
  return { n: use.length, ready: true, temperature: hot, form: est(3), trend: est(2) };
}
