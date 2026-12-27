/**
 * Power targets in % of the FTP set in Intervals.icu, sized on what the athlete has done in
 * the last 42 days instead of the textbook zone: the FTP estimate for Z1-Z4, the best
 * 5 minutes for Z5, the best minute for Z6. Without data the textbook range stays.
 */
import { num } from './number';
import { parsePowerCurve } from './coachEngine';
import { levelAt } from './powerReading';

export const ZONE_PCT = {
  Z1: [45, 55], Z2: [56, 75], Z3: [76, 90],
  Z4: [91, 105], Z5: [106, 120], Z6: [121, 150], Z7: [151, 200],
};
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function recentEftp(activities = [], today) {
  const since = new Date(`${today}T12:00:00Z`); since.setUTCDate(since.getUTCDate() - 42);
  const from = since.toISOString().slice(0, 10);
  const all = activities.filter(a => { const d = String(a.start_date_local || '').slice(0, 10); return d >= from && d <= today; })
    .map(a => num(a.icu_pm_ftp_watts) ?? num(a.icu_pm_ftp) ?? num(a.icu_eftp)).filter(w => w > 80);
  return all.length ? Math.round(Math.max(...all)) : null;
}

export function personalTargets({ ftp, eftp = null, recentCurve = null, reading = null }) {
  if (!ftp) return { zones: ZONE_PCT, why: null };
  const curve = parsePowerCurve(recentCurve);
  const best = (secs) => curve.find(p => p.secs === secs)?.watts || null;
  // Never harder than the FTP that is set: a higher estimate is proposed as a new FTP instead.
  const k = eftp ? clamp(eftp / ftp, 0.8, 1) : 1;
  const zones = Object.fromEntries(Object.entries(ZONE_PCT).map(([z, r]) => [z, z <= 'Z4' ? r.map(v => Math.round(v * k)) : r]));
  // Six weeks mostly ridden without a power meter say too little: the weeks before then help.
  const of = (secs) => { const l = levelAt(reading, secs); const b = best(secs); return l && l.watts > (b || 0) ? l : b ? { watts: b, old: false } : null; };
  const l5 = of(300); const l1 = of(60); const b5 = l5?.watts; const b1 = l1?.watts; const why = [];
  const say = (l) => (l.old ? `${Math.round(l.watts)} W (${Math.round(l.from)} il y a 6 à 12 semaines, moins 7 %)` : `${Math.round(l.watts)} W`);
  if (k < 0.98) why.push(`ton niveau actuel, environ ${eftp} W au seuil`);
  if (b5) {
    const lo = clamp((b5 / ftp) * 98, 96, 115); zones.Z5 = [Math.round(lo), Math.round(clamp((b5 / ftp) * 105, lo + 4, 122))];
    why.push(`tes 5 min à ${say(l5)}`);
  }
  if (b1) {
    const lo = clamp((b1 / ftp) * 85, zones.Z5[1] + 1, 140); zones.Z6 = [Math.round(lo), Math.round(clamp((b1 / ftp) * 95, lo + 5, 160))];
    why.push(`ta minute à ${say(l1)}`);
  }
  return { zones, why: why.length ? `Watts calés sur ${why.join(', ')}.` : null };
}
