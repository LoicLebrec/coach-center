/**
 * Reads the athlete's training against the athlete's own history: no population norm,
 * no LLM. Every sentence comes with the numbers it rests on.
 */
import { zoneSplit, isHardActivity, parsePowerCurve } from './coachEngine';
import { num } from './number';
import { powerGap } from './powerReading';

const RIDE = /ride|cycl|bike|velo/i;
const keyOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const addDays = (key, n) => { const d = new Date(`${key}T12:00:00`); d.setDate(d.getDate() + n); return keyOf(d); };
export const mondayOf = (key) => addDays(key, -((new Date(`${key}T12:00:00`).getDay() + 6) % 7));
export const dayKey = (a) => String(a?.start_date_local || a?.date || '').slice(0, 10);
export const isRide = (a) => RIDE.test(String(a?.type || 'Ride'));
export const loadOf = (a) => num(a.icu_training_load) || 0;
export const minutesOf = (a) => (num(a.moving_time) || 0) / 60;
export const wattsOf = (a) => num(a.icu_weighted_avg_watts) ?? num(a.icu_normalized_watts) ?? num(a.weighted_average_watts) ?? null;
export const hrOf = (a) => { const h = num(a.average_heartrate); return h > 60 ? h : null; };
const sum = (xs) => xs.reduce((s, x) => s + x, 0);
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const avg = (xs) => (xs.length ? sum(xs) / xs.length : null);
const longDate = (key) => new Date(`${key}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' }).replace(/^1 /, '1er ');
export const hm = (min) => (min >= 60 ? `${Math.floor(Math.round(min) / 60)} h ${String(Math.round(min) % 60).padStart(2, '0')}` : `${Math.round(min)} min`);

const DURATIONS = [
  { secs: 5, label: '5 s', what: 'ton sprint', work: '6 à 8 sprints de 6 s, 3 à 4 min faciles entre chaque' },
  { secs: 60, label: '1 min', what: 'tes efforts d’une minute', work: '6 à 8 fois 45 s à 1 min très fort, 3 min faciles entre chaque' },
  { secs: 300, label: '5 min', what: 'tes efforts de 5 minutes', work: '2 séries de 10 fois 30 s fort / 15 s facile, ou 5 fois 3 min' },
  { secs: 1200, label: '20 min', what: 'tes efforts longs au seuil', work: '3 fois 10 min au seuil, 5 min faciles entre chaque' },
];

const bestAt = (curve, secs) => {
  if (!curve.length) return null;
  const p = curve.reduce((b, x) => (Math.abs(x.secs - secs) < Math.abs(b.secs - secs) ? x : b));
  return Math.abs(p.secs - secs) <= secs * 0.1 ? p.watts : null;
};

/** Best power of the last 42 days next to the best of the last year. */
export function powerNow(curves) {
  const list = curves?.list || [];
  const recent = parsePowerCurve(list.find(c => c.id === '42d')); const year = parsePowerCurve(list.find(c => c.id === '1y'));
  return DURATIONS.map(d => {
    const now = bestAt(recent, d.secs); const best = bestAt(year, d.secs);
    return now && best ? { ...d, now: Math.round(now), best: Math.round(best), pct: Math.round((now / best) * 100) } : null;
  }).filter(Boolean);
}

/**
 * The duration where this athlete is behind, or null with the reason. Best efforts of six weeks can
 * only be compared with a year when most rides were measured, and a drop everywhere is lost fitness,
 * not a weak point.
 */
export function weakPoint(power, activities = [], today) {
  const rides = activities.filter(a => dayKey(a) <= today && dayKey(a) >= addDays(today, -41) && isRide(a) && minutesOf(a) >= 20);
  const measured = rides.filter(a => wattsOf(a)).length;
  const base = { rides: rides.length, measured };
  if (rides.length && measured < rides.length / 2) return { ...base, weakest: null, reason: 'unmeasured' };
  if (power.length < 3) return { ...base, weakest: null, reason: 'none' };
  const w = power.reduce((b, p) => (p.pct < b.pct ? p : b));
  if (w.pct >= 93) return { ...base, weakest: null, reason: 'none' };
  const others = median(power.filter(p => p !== w).map(p => p.pct));
  return others - w.pct >= 6 ? { ...base, weakest: w, reason: null } : { ...base, weakest: null, reason: 'general' };
}

export function readTraining({ activities = [], wellness = [], curves = null, reading = null, today }) {
  const acts = activities.filter(a => dayKey(a) && dayKey(a) <= today);
  const between = (from, to) => acts.filter(a => dayKey(a) >= from && dayKey(a) <= to);

  // Fitness against the athlete's own last 90 days.
  const ws = wellness.map(w => ({ day: w.id, ctl: num(w.icu_ctl ?? w.ctl), atl: num(w.icu_atl ?? w.atl), hr: num(w.restingHR) }))
    .filter(w => w.day && w.day <= today).sort((a, b) => a.day.localeCompare(b.day));
  const fit = ws.filter(w => w.ctl != null && w.day >= addDays(today, -90));
  const last = fit[fit.length - 1] || null;
  const peak = fit.length ? fit.reduce((b, w) => (w.ctl > b.ctl ? w : b)) : null;
  const month = last ? fit.filter(w => w.day <= addDays(last.day, -28)).pop() : null;
  const fitness = last ? {
    now: Math.round(last.ctl), form: last.atl != null ? Math.round(last.ctl) - Math.round(last.atl) : null,
    peak: Math.round(peak.ctl), peakDay: peak.day, drop: Math.round((1 - last.ctl / peak.ctl) * 100),
    month: month ? Math.round(last.ctl - month.ctl) : null,
  } : null;

  // The last 8 calendar weeks; the habits use the last 28 days, always complete.
  const monday = mondayOf(today);
  const weeks = Array.from({ length: 8 }, (_, i) => {
    const start = addDays(monday, (i - 7) * 7);
    const l = between(start, addDays(start, 6));
    return { start, load: Math.round(sum(l.map(loadOf))), minutes: sum(l.map(minutesOf)), current: start === monday };
  });
  const span = (from, to) => {
    const l = between(from, to); const rides = l.filter(isRide);
    const z = l.map(zoneSplit).filter(s => s && s.source !== 'if');
    const t = { low: sum(z.map(s => s.low)), mid: sum(z.map(s => s.mid)), high: sum(z.map(s => s.high)) };
    const total = t.low + t.mid + t.high;
    return {
      load: Math.round(sum(l.map(loadOf)) / 4), minutes: sum(l.map(minutesOf)) / 4,
      hard: new Set(l.filter(isHardActivity).map(dayKey)).size, long: rides.filter(a => minutesOf(a) >= 120).length,
      days: new Set(l.map(dayKey)).size, rides: rides.length, withPower: rides.filter(a => wattsOf(a)).length,
      zones: total ? { low: Math.round((t.low / total) * 100), mid: Math.round((t.mid / total) * 100), high: Math.round((t.high / total) * 100) } : null,
    };
  };
  const now = span(addDays(today, -27), today); const before = span(addDays(today, -55), addDays(today, -28));

  const hrNow = ws.filter(w => w.hr && w.day > addDays(today, -7)).map(w => w.hr);
  const hrBase = ws.filter(w => w.hr && w.day <= addDays(today, -7) && w.day > addDays(today, -60)).map(w => w.hr);
  const restHr = hrNow.length >= 3 && hrBase.length >= 14 ? { now: Math.round(avg(hrNow)), base: Math.round(avg(hrBase)) } : null;

  const power = powerNow(curves);
  // The full curve when it is there: each duration against its usual level, not against one record.
  const gap = powerGap(reading); const g = gap?.weakest;
  const weak = gap ? { reason: reading.thin ? 'unmeasured' : null, measured: reading.cover.measured, rides: reading.cover.rides, weakest: g ? { ...DURATIONS.find(d => d.secs === g.secs), now: g.judged, best: g.usual, pct: g.pct } : null } : weakPoint(power, acts, today);
  const { weakest } = weak; const long = reading?.rows.find(r => r.secs === 1200);
  // By definition a weekly load of 7 × fitness keeps fitness where it is.
  const hold = fitness ? fitness.now * 7 : null;

  const headline = !fitness ? null
    : fitness.drop >= 15 && ['same', 'up'].includes(long?.state) ? 'Tu roules moins qu’à ton pic, mais tes watts longs tiennent.'
    : fitness.drop >= 15 ? `Tu es ${fitness.drop} % sous ta meilleure condition des 90 derniers jours.`
      : fitness.drop <= 3 ? 'Tu es à ta meilleure condition des 90 derniers jours.'
        : 'Tu es proche de ta meilleure condition des 90 derniers jours.';

  const todo = [];
  if (restHr && restHr.now - restHr.base >= 5) {
    todo.push({ title: 'Lève le pied quelques jours', text: `Ton cœur au repos est à ${restHr.now} cette semaine, contre ${restHr.base} d’habitude.` });
  }
  if (hold && now.load < hold * 0.95) {
    todo.push({ title: `Vise environ ${Math.round(hold / 10) * 10} de charge par semaine en moyenne`, text: `C’est ce qu’il faut pour garder ta condition. Tu fais ${now.load} en moyenne depuis 4 semaines, donc elle baisse.` });
  } else if (hold && fitness.drop >= 15) {
    const lo = Math.round((hold * 1.05) / 10) * 10; const hi = Math.round((hold * 1.15) / 10) * 10;
    todo.push({ title: `Vise ${lo} à ${hi} de charge par semaine`, text: `${Math.round(hold / 10) * 10} suffit à garder ta condition, un peu plus la fait remonter sans à-coup. Baisse avant une course importante.` });
  }
  if (weak.reason === 'unmeasured' && power.length) {
    todo.push({ title: 'Roule avec le capteur de puissance', text: `Depuis 6 semaines, ${weak.measured} de tes ${weak.rides} sorties ont la puissance. Garde-le au moins pour les séances dures : sans lui, l’app ne peut pas dire ce que tu dois travailler.` });
  }
  if (weakest) {
    todo.push({ title: `Travaille ${weakest.what}`, text: `${weakest.now} W en ce moment, ${weakest.best} W ${gap ? 'd’habitude' : 'au mieux sur un an'} (${weakest.pct} %). Par exemple : ${weakest.work}.` });
  }
  if (now.long === 0 && before.long > 0) {
    todo.push({ title: 'Remets une sortie longue', text: `Aucune sortie de 2 h ou plus depuis 4 semaines, contre ${before.long} sur les 4 précédentes.` });
  }
  if (now.hard > 12) {
    todo.push({ title: 'Garde des jours vraiment faciles', text: `${now.hard} jours avec de l’intensité en 4 semaines, soit plus de 3 par semaine.` });
  }

  return {
    headline, fitness, hold, weeks, now, before, restHr, power, weakest, todo: todo.slice(0, 3),
    fitnessText: !fitness ? null : `Condition ${fitness.now}, contre ${fitness.peak} le ${longDate(fitness.peakDay)}.${
      fitness.month == null ? '' : Math.abs(fitness.month) < 2 ? ' Elle est stable depuis un mois.' : ` Elle a ${fitness.month > 0 ? 'gagné' : 'perdu'} ${Math.abs(fitness.month)} points en un mois.`}`,
  };
}

/** One ride against the athlete's own rides of similar length and intensity (last 120 days). */
export function compareRide(ride, activities = [], isRaceDay = false) {
  if (!ride) return null;
  const day = dayKey(ride); const min = minutesOf(ride); const f = num(ride.icu_intensity);
  const pct = f == null ? null : f > 3 ? f : f * 100;
  const past = activities.filter(a => a.id !== ride.id && isRide(a) && dayKey(a) < day && dayKey(a) >= addDays(day, -120) && minutesOf(a) >= 20);
  const like = past.filter(a => {
    const g = num(a.icu_intensity); const p = g == null ? null : g > 3 ? g : g * 100;
    return minutesOf(a) >= min * 0.65 && minutesOf(a) <= min * 1.5 && pct != null && p != null && Math.abs(p - pct) <= 10;
  });
  const lines = [];
  const load = loadOf(ride);
  if (load && past.length >= 10) {
    const rank = past.filter(a => loadOf(a) > load).length + 1;
    const share = Math.round((past.filter(a => loadOf(a) < load).length / past.length) * 100);
    lines.push(rank <= 5 ? { label: 'Charge', text: `${Math.round(load)} : ${rank === 1 ? 'ta plus grosse sortie' : `ta ${rank}e plus grosse sortie`} en 4 mois.` }
      : { label: 'Charge', text: `${Math.round(load)} : plus que ${share} % de tes sorties des 4 derniers mois.` });
  }
  const w = wattsOf(ride); const h = hrOf(ride);
  const ref = like.filter(a => wattsOf(a) && hrOf(a)).map(a => wattsOf(a) / hrOf(a));
  if (w && h && ref.length >= 4) {
    const usual = Math.round(median(ref) * h); const diff = Math.round((w / usual - 1) * 100);
    lines.push({
      label: 'Puissance à ce pouls', tone: diff >= 6 ? 'green' : diff <= -6 ? 'orange' : null,
      text: `${Math.round(w)} W à ${Math.round(h)} bpm. D’habitude, à ce pouls : ${usual} W (${diff > 0 ? '+' : ''}${diff} %, sur ${ref.length} sorties comparables).`,
    });
  } else if (!w) {
    lines.push({ label: 'Puissance', text: 'Pas de puissance sur cette sortie : l’analyse s’appuie sur le pouls et la durée.' });
  }
  const z = zoneSplit(ride);
  if (z && z.source !== 'if') {
    const high = Math.round(z.high / 60);
    const usual = like.map(zoneSplit).filter(s => s && s.source === z.source).map(s => s.high / 60);
    lines.push({ label: 'Temps au seuil et au-dessus', text: `${high} min${usual.length >= 4 ? `, contre ${Math.round(median(usual))} min d’habitude sur une sortie comparable` : ''}.` });
  }
  const hard = isRaceDay || isHardActivity(ride);
  const kind = isRaceDay ? 'Jour de course' : hard ? 'Sortie avec de l’intensité' : min >= 150 ? 'Sortie longue' : pct != null && pct < 60 ? 'Sortie facile' : pct != null && pct >= 76 ? 'Sortie soutenue' : 'Endurance';
  const next = isRaceDay || load >= 150 ? 'Compte un à deux jours faciles derrière.' : hard ? 'Mets un jour facile avant la prochaine séance intense.' : pct != null && pct >= 72 && min < 100 ? 'Plutôt appuyée pour de l’endurance : descends un peu si le but était de récupérer.' : null;
  return { kind, lines, next, similar: like.length };
}
