/**
 * Last nights from the watch, against the athlete's own usual night. A night of 6 h or less is what
 * studies call sleep loss (Craven 2022, 227 results: performance falls on average, with very mixed
 * sizes). Only used to protect a day: a long night never makes a session harder.
 */
import { num } from './number';

const back = (key, n) => { const d = new Date(`${key}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
export const hoursText = (h) => { const m = Math.round(h * 60); return `${Math.floor(m / 60)} h${m % 60 ? ` ${String(m % 60).padStart(2, '0')}` : ''}`; };

export function readSleep(wellness = [], today) {
  const by = new Map(wellness.map(w => [w.id, (num(w.sleepSecs) || 0) / 3600]).filter(([, h]) => h >= 2 && h <= 14));
  const span = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => by.get(back(today, from + i))).filter(Boolean);
  const usualNights = span(3, 30).sort((a, b) => a - b);
  const usual = usualNights.length >= 10 ? usualNights[usualNights.length >> 1] : null;
  const night = by.get(today) || null; const month = span(0, 27);
  const short = (h) => h <= 6 && (usual == null || h <= usual - 0.75);
  const lastShort = span(0, 2).filter(short).length;
  let delta = 0; let reason = null;
  if (night && short(night)) {
    const than = usual ? `, contre ${hoursText(usual)} d’habitude` : '';
    if (night < 4.5 || lastShort >= 2) { delta = -28; reason = lastShort >= 2 ? `${lastShort} nuits courtes sur 3, la dernière de ${hoursText(night)}` : `Nuit très courte : ${hoursText(night)}${than}`; }
    else { delta = -14; reason = `Nuit courte : ${hoursText(night)}${than}`; }
  }
  return { night, usual, delta, reason, nights: month.length, mean: month.length >= 7 ? month.reduce((s, h) => s + h, 0) / month.length : null, shortNights: month.filter(h => h <= 6).length };
}
