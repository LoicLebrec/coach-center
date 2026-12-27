/**
 * The session the widget shows is the one that waits on the watch.
 *
 * Intervals.icu sends its calendar to COROS, Garmin and others, so today's final session (plan +
 * form + time available) is written there as a structured workout. `coach_events` remembers which
 * calendar events are ours: 'claude' = planned with the connector, kept with its original in `base`
 * while a shorter or easier version is in the calendar; 'auto' = written here for a day with
 * nothing planned. An event made by the athlete or a coach is never touched.
 */
const { all, run } = require('./db');
const { watchWorkout } = require('../_lib/daily-plan');

const FIELDS = ['name', 'description', 'moving_time', 'tags'];
const dayOf = (x) => String(x?.start_date_local || '').slice(0, 10);

async function coachEvents(userId) {
  const rows = await all('SELECT event_id, day, kind, type, base FROM coach_events WHERE user_id = ?', [userId]);
  return rows.map(r => ({ eventId: String(r.event_id), day: r.day, kind: r.kind, type: r.type, base: r.base ? JSON.parse(r.base) : null }));
}

const forget = (userId, eventId) => run('DELETE FROM coach_events WHERE user_id = ? AND event_id = ?', [userId, String(eventId)]);
const remember = (userId, e) => run(
  `INSERT INTO coach_events (user_id, event_id, day, kind, type, base) VALUES (?, ?, ?, ?, ?, ?)
   ON CONFLICT (user_id, event_id) DO UPDATE SET day = EXCLUDED.day, kind = EXCLUDED.kind, type = EXCLUDED.type, base = EXCLUDED.base`,
  [userId, String(e.eventId), e.day, e.kind, e.type || null, e.base ? JSON.stringify(e.base) : null]
);

const same = (a, b) => a.name === b.name && String(a.description || '').trim() === String(b.description || '').trim();
const pick = (e) => Object.fromEntries(FIELDS.filter(k => e[k] != null).map(k => [k, e[k]]));

/**
 * call(method, path, params, data): Intervals.icu for this athlete. events: as Intervals.icu
 * returned them (before restoreEvents). Returns { status, name }:
 * sent | ridden | race | rest | own (planned by someone else).
 */
async function syncToday({ userId, call, day, events, rows, activities }) {
  const today = day.today;
  const here = new Map(events.filter(e => dayOf(e) === today).map(e => [String(e.id), e]));
  const mine = rows.filter(r => here.has(r.eventId));
  const autos = mine.filter(r => r.kind === 'auto');
  const dropAutos = async (keep = null) => {
    for (const r of autos) {
      if (r.eventId === keep) continue;
      await call('delete', `/events/${encodeURIComponent(r.eventId)}`);
      await forget(userId, r.eventId);
    }
  };

  // Once ridden, the plan of the day stays as it was.
  if ((activities || []).some(a => dayOf(a) === today && (Number(a.moving_time) || 0) >= 1200)) return { status: 'ridden' };
  if (day.cal.race) { await dropAutos(); return { status: 'race' }; }

  const want = watchWorkout(day);
  const planned = day.cal.planned;
  const row = planned && !planned._local ? mine.find(r => r.kind === 'claude' && r.eventId === String(planned.id)) : null;

  if (row) {
    await dropAutos();
    const now = here.get(row.eventId);
    const original = row.base || pick(now);
    // Unchanged plan: the calendar holds the original, word for word.
    const target = !want ? (day.base.rest && !day.base.unavailable ? original
      : { name: day.base.unavailable ? 'Pas dispo' : 'Repos conseillé', description: `Séance prévue au départ : ${original.name}.`, moving_time: 0, tags: ['coach:rest'] })
      : day.changes.length || day.base.source !== 'planned' ? pick(want) : original;
    const adapted = target !== original;
    if (!same(now, target)) await call('put', `/events/${encodeURIComponent(row.eventId)}`, null, { ...target, category: 'WORKOUT', type: 'Ride', start_date_local: `${today}T00:00:00` });
    if (adapted !== !!row.base) await remember(userId, { ...row, base: adapted ? original : null });
    return { status: want ? 'sent' : 'rest', name: target.name };
  }

  // Planned by the athlete, a coach or another app: theirs, and Intervals.icu sends it itself.
  const others = [...here.values()].filter(e => !mine.some(r => r.eventId === String(e.id)) && String(e.category) === 'WORKOUT');
  if (others.length) { await dropAutos(); return { status: 'own', name: others[0].name }; }

  if (!want) { await dropAutos(); return { status: 'rest' }; }
  const body = { ...pick(want), category: 'WORKOUT', type: 'Ride', start_date_local: `${today}T00:00:00` };
  const auto = autos[0];
  if (!auto) {
    const saved = await call('post', '/events', null, body);
    if (saved?.id != null) await remember(userId, { eventId: saved.id, day: today, kind: 'auto', type: want.trainingType });
  } else {
    await dropAutos(auto.eventId);
    if (!same(here.get(auto.eventId), body)) await call('put', `/events/${encodeURIComponent(auto.eventId)}`, null, body);
  }
  return { status: 'sent', name: want.name };
}

/** Writes the coming days nobody else planned; ahead: { day: workout | null } (null = rest). */
async function syncAhead({ userId, call, ahead, today, events, rows }) {
  const autos = rows.filter(r => r.kind === 'auto' && r.day > today);
  const byId = new Map(events.map(e => [String(e.id), e]));
  const end = new Date(`${today}T12:00:00Z`); end.setUTCDate(end.getUTCDate() + 6);
  const last = end.toISOString().slice(0, 10);
  for (const r of autos) {
    if (!byId.has(r.eventId)) { if (events.length) await forget(userId, r.eventId); continue; }
    const day = dayOf(byId.get(r.eventId)); const want = ahead[day];
    const first = autos.find(x => byId.has(x.eventId) && dayOf(byId.get(x.eventId)) === day) === r;
    if (want && first) continue;
    // Taken by a race, a coach's session or a rest day.
    if (day <= last) { await call('delete', `/events/${encodeURIComponent(r.eventId)}`); await forget(userId, r.eventId); }
  }
  for (const [day, want] of Object.entries(ahead)) {
    if (!want) continue;
    const body = { ...pick(want), category: 'WORKOUT', type: 'Ride', start_date_local: `${day}T00:00:00` };
    const row = autos.find(r => byId.has(r.eventId) && dayOf(byId.get(r.eventId)) === day);
    if (!row) {
      const saved = await call('post', '/events', null, body);
      if (saved?.id != null) await remember(userId, { eventId: saved.id, day, kind: 'auto', type: want.trainingType });
    } else if (!same(byId.get(row.eventId), body)) await call('put', `/events/${encodeURIComponent(row.eventId)}`, null, body);
  }
}

module.exports = { coachEvents, remember, forget, syncToday, syncAhead };
