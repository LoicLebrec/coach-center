/**
 * When the athlete can ride: { 'YYYY-MM-DD': { off: true } | { minutes: 60 } }.
 * Days with no entry are "as planned"; minutes = the time the athlete has, which
 * becomes the session's length. Stored as one preference, past days pruned.
 */
import persistence from './persistence';

const KEY = 'availability';
const WEEK_KEY = 'availability-week';

export const AVAILABILITY_OPTIONS = [
  { value: '', label: 'Comme prévu' },
  { value: 'off', label: 'Pas dispo' },
  { value: '30', label: '30 min' },
  { value: '45', label: '45 min' },
  { value: '60', label: '1 h' },
  { value: '90', label: '1 h 30' },
  { value: '120', label: '2 h' },
  { value: '150', label: '2 h 30' },
  { value: '180', label: '3 h' },
  { value: '240', label: '4 h' },
];

const todayKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

async function loadDays() {
  const all = await persistence.getPref(KEY, {}).catch(() => ({}));
  const today = todayKey();
  return Object.fromEntries(Object.entries(all || {}).filter(([k]) => k >= today));
}

const entryOf = (value) => (value === 'off' ? { off: true } : { minutes: Number(value) });

/** Usual time per weekday, Monday first: ['', '60', 'off', …]. '' = no limit. */
export async function loadWeekTime() {
  const w = await persistence.getPref(WEEK_KEY, null).catch(() => null);
  return Array.from({ length: 7 }, (_, i) => w?.[i] || '');
}

export async function saveWeekTime(week) {
  await persistence.savePref(WEEK_KEY, week).catch(() => { });
  const all = await loadAvailability();
  window.dispatchEvent(new CustomEvent('availability-changed', { detail: all }));
  return all;
}

/** Days set by hand, and the usual weekday time for the others (next 4 weeks). */
export async function loadAvailability() {
  const [days, week] = await Promise.all([loadDays(), loadWeekTime()]);
  if (!week.some(Boolean)) return days;
  const out = {};
  const d = new Date(`${todayKey()}T12:00:00`);
  for (let i = 0; i < 28; i++, d.setDate(d.getDate() + 1)) {
    const v = week[(d.getDay() + 6) % 7];
    if (v) out[`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`] = { ...entryOf(v), usual: true };
  }
  return { ...out, ...days };
}

/** value: '' (as planned), 'off', or minutes as a string. Returns the new map. */
export async function setAvailability(date, value) {
  const days = await loadDays();
  if (!value) delete days[date];
  else days[date] = entryOf(value);
  await persistence.savePref(KEY, days).catch(() => { });
  const all = await loadAvailability();
  window.dispatchEvent(new CustomEvent('availability-changed', { detail: all }));
  return all;
}

export function availabilityValue(entry) {
  if (!entry) return '';
  if (entry.off) return 'off';
  return entry.minutes ? String(entry.minutes) : '';
}

export function availabilityLabel(entry) {
  if (!entry) return null;
  if (entry.off) return 'Pas dispo';
  const m = entry.minutes;
  return m ? (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60}` : ''}` : `${m} min`) : null;
}
