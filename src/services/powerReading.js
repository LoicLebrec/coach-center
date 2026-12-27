/**
 * The athlete's power curve read in full, against the athlete's own year.
 *
 * Eight windows of six weeks. The reference for each duration is the usual best of a window (their
 * median), not the record of the year: one all-out test would make every normal month look weak.
 * Intervals.icu gives the curves; nothing here is a population norm.
 */
import { num } from './number';
import { parsePowerCurve } from './coachEngine';

const DAY = 86400000;
const at = (k) => Date.parse(`${k}T12:00:00Z`);
const add = (k, n) => new Date(at(k) + n * DAY).toISOString().slice(0, 10);
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const dayOf = (a) => String(a?.start_date_local || '').slice(0, 10);
const WINDOWS = 8;

/** Asked together with '1y': the last eight windows of 42 days, newest first. */
export const curveRanges = (today) => ['1y', ...Array.from({ length: WINDOWS }, (_, i) => `r.${add(today, -41 - 42 * i)}.${add(today, -42 * i)}`)];

export const QUALITIES = [
  { secs: 5, label: '5 s', name: 'Sprint', use: 'le sprint et les sorties de virage' },
  { secs: 30, label: '30 s', name: 'Relances', use: 'les relances et les attaques' },
  { secs: 60, label: '1 min', name: 'Efforts d’une minute', use: 'les bosses courtes et les départs' },
  { secs: 300, label: '5 min', name: 'Efforts de 5 minutes', use: 'les bosses de quelques minutes et les échappées' },
  { secs: 1200, label: '20 min', name: 'Efforts longs', use: 'rouler fort longtemps, seul ou en petit groupe' },
  { secs: 3600, label: '1 h', name: 'Endurance rapide', use: 'la durée d’une course de cyclo-cross ou la fin des longues courses' },
];

const near = (curve, secs) => {
  if (!curve.length) return null;
  const p = curve.reduce((b, x) => (Math.abs(x.secs - secs) < Math.abs(b.secs - secs) ? x : b));
  return Math.abs(p.secs - secs) <= secs * 0.1 ? p.watts : null;
};

function windowsOf(yearCurve) {
  // The range is in the id, or in the start date when the id is written another way.
  return (yearCurve?.list || []).filter(c => !/^\d+[dy]$/.test(c.id || ''))
    .map(c => { const from = /^r\.(\d{4}-\d\d-\d\d)/.exec(c.id || '')?.[1] || String(c.start_date_local || '').slice(0, 10); return from ? { from, to: add(from, 41), curve: parsePowerCurve(c) } : null; })
    .filter(Boolean)
    .sort((a, b) => b.from.localeCompare(a.from));
}

/** Rides of a window, and how many had a power meter. */
function coverage(activities, from, to) {
  const rides = activities.filter(a => dayOf(a) >= from && dayOf(a) <= to && /ride|cycl/i.test(a.type || '') && (num(a.moving_time) || 0) >= 1200);
  return { rides: rides.length, measured: rides.filter(a => num(a.icu_weighted_avg_watts) ?? num(a.icu_normalized_watts)).length };
}

/** null when the curves are not there yet. */
export function readPower({ yearCurve, activities = [], weight = null }) {
  const windows = windowsOf(yearCurve); if (!windows.length || !windows[0].curve.length) return null;
  const year = parsePowerCurve((yearCurve.list || []).find(c => c.id === '1y'));
  const cover = [0, 1].map(i => (windows[i] ? coverage(activities, windows[i].from, windows[i].to) : { rides: 0, measured: 0 }));
  // A power meter left at home hides the efforts: then the window before still counts.
  const thin = cover[0].rides >= 6 && cover[0].measured < cover[0].rides / 2;
  const rows = QUALITIES.map(q => {
    const w = windows.map(x => near(x.curve, q.secs)); const older = w.slice(1).filter(Boolean);
    const now = w[0]; if (!now) return null;
    const usual = older.length >= 3 ? median(older) : null; const best = Math.max(near(year, q.secs) || 0, ...w.filter(Boolean));
    const top = w.findIndex(x => x && x >= best * 0.995);
    const vs = usual ? Math.round((now / usual - 1) * 100) : null;
    const state = vs == null ? null : vs >= 4 ? 'up' : vs <= -5 ? (thin ? 'unknown' : 'down') : 'same';
    return {
      ...q, now: Math.round(now), before: w[1] ? Math.round(w[1]) : null, usual: usual ? Math.round(usual) : null, best: Math.round(best),
      bestFrom: top >= 0 ? windows[top].from : null, bestTo: top >= 0 ? windows[top].to : null, kg: weight ? now / weight : null, vs, state,
      series: windows.map((x, i) => ({ from: x.from, to: x.to, watts: w[i] ? Math.round(w[i]) : null })).reverse(),
    };
  }).filter(Boolean);
  return { rows, thin, cover: cover[0], windows, year, model: longModel(windows[0].curve), usualCurve: usualCurve(windows) };
}

/** The usual curve, point by point, for the drawing. */
function usualCurve(windows) {
  const older = windows.slice(1).filter(w => w.curve.length); if (older.length < 3) return [];
  return windows[0].curve.map(p => { const v = older.map(w => near(w.curve, p.secs)).filter(Boolean); return v.length >= 3 ? { secs: p.secs, watts: median(v) } : null; }).filter(Boolean);
}

/** Two-parameter critical power on 3 to 20 min: what lasts, and the reserve above it. Low when the efforts were not all out. */
function longModel(curve) {
  const pts = [180, 300, 600, 1200].map(s => [s, near(curve, s)]).filter(p => p[1]); if (pts.length < 4) return null;
  const mx = pts.reduce((s, p) => s + p[0], 0) / 4; const my = pts.reduce((s, p) => s + p[0] * p[1], 0) / 4;
  const cp = pts.reduce((s, p) => s + (p[0] - mx) * (p[0] * p[1] - my), 0) / pts.reduce((s, p) => s + (p[0] - mx) ** 2, 0); const w = my - cp * mx;
  return cp > 80 && w > 3000 && w < 45000 ? { cp: Math.round(cp), reserve: Math.round(w / 100) / 10 } : null;
}

/**
 * The level the sessions are sized on: the best of six weeks. When most of those rides had no power
 * meter, the window before counts too, less 7 % for the time that has passed (a cautious choice).
 */
export function levelAt(reading, secs) {
  const now = near(reading?.windows?.[0]?.curve || [], secs); const before = near(reading?.windows?.[1]?.curve || [], secs);
  if (!reading?.thin || !before || (now && before * 0.93 <= now)) return now ? { watts: now, old: false } : null;
  return { watts: before * 0.93, old: true, from: before };
}

/** What the plan should work on: a duration clearly under its usual level, more than the others. */
export function powerGap(reading) {
  if (!reading) return null;
  const rows = reading.rows.filter(r => [5, 60, 300, 1200].includes(r.secs) && r.usual).map(r => {
    // With few measured rides, the best of twelve weeks is the fair one to judge.
    const v = reading.thin ? Math.max(r.now, r.before || 0) : r.now; return { ...r, judged: v, pct: Math.round((v / r.usual) * 100) };
  });
  if (rows.length < 3) return null;
  const low = rows.reduce((b, r) => (r.pct < b.pct ? r : b)); const others = median(rows.filter(r => r !== low).map(r => r.pct));
  return { weakest: low.pct < 95 && others - low.pct >= 5 ? low : null, general: rows.every(r => r.pct < 95), rows };
}

const month = (k) => new Date(`${k}T12:00:00`).toLocaleDateString('fr-FR', { month: 'long' });
export const spanText = (r) => (!r.bestFrom ? '' : month(r.bestFrom) === month(r.bestTo) ? `en ${month(r.bestTo)}` : `entre ${month(r.bestFrom)} et ${month(r.bestTo)}`);

/** Sentences for the athlete, the most useful first. fitness: { now, peak } from the load curve. */
export function powerStory(reading, fitness = null) {
  if (!reading) return [];
  const by = (s) => reading.rows.find(r => r.secs === s); const out = [];
  const long = by(1200); const drop = fitness?.peak && fitness.now ? fitness.peak - fitness.now : 0;
  if (long?.usual && drop >= 10 && long.state === 'same') out.push(`Ta courbe de condition a perdu ${Math.round(drop)} points, mais tes 20 min tiennent : ${long.now} W, contre ${long.usual} d’habitude. Tu as moins roulé, tu n’as pas perdu ton niveau long.`);
  else if (long?.state === 'down') out.push(`Tes 20 min sont à ${long.now} W, contre ${long.usual} d’habitude : c’est du niveau à reprendre, avec du volume et du seuil.`);
  else if (long?.state === 'up') out.push(`Tes 20 min sont à ${long.now} W, au-dessus de ton niveau habituel (${long.usual}).`);
  const up = reading.rows.filter(r => r.state === 'up' && r !== long); if (up.length) out.push(`En hausse : ${up.map(r => `${r.label} à ${r.now} W, contre ${r.usual} d’habitude`).join(' ; ')}.`);
  const down = reading.rows.filter(r => r.state === 'down' && r !== long); if (down.length) out.push(`En dessous de ton habitude : ${down.map(r => `${r.label} à ${r.now} W, contre ${r.usual}`).join(' ; ')}.`);
  const un = reading.rows.filter(r => r.state === 'unknown'); if (un.length) out.push(`Pas de conclusion sur ${un.map(r => r.label).join(', ')} : ${reading.cover.measured} de tes ${reading.cover.rides} sorties ont la puissance, donc tes efforts sans capteur manquent.`);
  const test = reading.rows.filter(r => r.usual && r.best > r.usual * 1.2); if (test.length) out.push(`Un effort à part : ${test.map(r => `${r.best} W sur ${r.label} ${spanText(r)}`).join(' ; ')}, loin au-dessus de tes autres mois. L’app ne s’en sert pas comme niveau normal.`);
  return out;
}
