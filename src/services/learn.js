/**
 * What the past rides say about this athlete: does the form score go with power at a given pulse, and
 * is that power moving? Regression with a bootstrap interval. Shown, never used to steer the plan:
 * tiredness can also lower the pulse, so the reading is ambiguous.
 *
 * Pure and deterministic: the same data gives the same answer on the phone and on the server.
 */
import { num } from './number';

const dayOf = (a) => String(a?.start_date_local || '').slice(0, 10);
const sum = (xs) => xs.reduce((s, x) => s + x, 0);

export function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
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
