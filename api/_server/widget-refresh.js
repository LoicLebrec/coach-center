/**
 * Morning refresh of the widget snapshot, server-side.
 * Fetches Intervals.icu with the user's (encrypted) API key, then runs the same
 * pipeline as the Today view (bundled from src/services/dailyPlan.js).
 */
const axios = require('axios');
const { get, run, all } = require('./db');
const { decrypt } = require('./crypto');
const { curveRanges, profileFromData, weekRanges, computeDay, buildSnapshot, buildOutlook, watchAhead, restoreEvents } = require('../_lib/daily-plan');
const { coachEvents, syncToday, syncAhead } = require('./watch');

const ICU = 'https://intervals.icu/api/v1';

function dayInZone(tz, offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  // en-CA formats as YYYY-MM-DD
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

function normalizeAthlete(raw, fallback = {}) {
  if (!raw) return fallback;
  const ride = (raw.sportSettings || []).find(s => (s.types || []).some(t => /Ride/.test(t)));
  return {
    ...raw,
    icu_ftp: raw.icu_ftp ?? ride?.ftp ?? fallback.icu_ftp ?? null,
    icu_weight: raw.icu_weight ?? raw.weight ?? fallback.icu_weight ?? null,
  };
}

async function fetchIntervals(athleteId, apiKey, today) {
  const auth = { username: 'API_KEY', password: apiKey };
  const q = (path, params) => axios.get(`${ICU}${path}`, { auth, params, timeout: 20000 }).then(r => r.data);
  const shift = (n) => {
    const d = new Date(`${today}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  const [wellness, activities, athlete, events, powerCurve, recentCurve, yearCurve] = await Promise.allSettled([
    q(`/athlete/${athleteId}/wellness`, { oldest: shift(-90), newest: today }),
    q(`/athlete/${athleteId}/activities`, { oldest: shift(-120), newest: today }),
    q(`/athlete/${athleteId}`),
    q(`/athlete/${athleteId}/events`, { oldest: shift(-90), newest: shift(200) }),
    q(`/athlete/${athleteId}/power-curves`, { type: 'Ride', start: '2010-01-01', end: today }),
    q(`/athlete/${athleteId}/power-curves`, { type: 'Ride', curves: '42d' }),
    q(`/athlete/${athleteId}/power-curves`, { type: 'Ride', curves: curveRanges(today).join(',') }),
  ]);
  if (wellness.status === 'rejected' && activities.status === 'rejected') {
    throw new Error(`Intervals.icu: ${wellness.reason?.response?.status || wellness.reason?.message}`);
  }
  const val = (r, d) => (r.status === 'fulfilled' ? r.value ?? d : d);
  return {
    wellness: val(wellness, []),
    activities: val(activities, []),
    athlete: val(athlete, null),
    events: val(events, []),
    powerCurve: val(powerCurve, null),
    recentCurve: val(recentCurve, null),
    yearCurve: val(yearCurve, null),
    // An unreadable calendar must not look like an empty one: nothing is written then.
    eventsOk: events.status === 'fulfilled',
  };
}

/**
 * Recompute and store one user's snapshot.
 * Skips when the app already pushed a snapshot today (it has the check-in answers).
 */
function icuCall(athleteId, apiKey) {
  return async (method, path, params, data) => {
    try {
      return (await axios({ method, url: `${ICU}/athlete/${encodeURIComponent(athleteId)}${path}`, auth: { username: 'API_KEY', password: apiKey }, params, data, timeout: 20000 })).data;
    } catch (err) {
      // Never pass the axios error on: its config holds the API key.
      throw new Error(`Intervals.icu: ${err.response?.status || err.code || 'no answer'}`);
    }
  };
}

async function refreshUser(userId, { force = false } = {}) {
  const creds = await get('SELECT athlete_id, enc_api_key FROM widget_intervals WHERE user_id = ?', [userId]);
  if (!creds) return { userId, status: 'no-credentials' };
  const row = await get('SELECT data, context, source FROM widget_snapshots WHERE user_id = ?', [userId]);
  const context = row?.context ? JSON.parse(row.context) : {};
  const today = dayInZone(context.tz);

  if (!force && row?.data && row.source === 'app') {
    const prev = JSON.parse(row.data);
    if (prev?.date === today) return { userId, status: 'skipped-app-fresh' };
  }

  try {
    const apiKey = decrypt(creds.enc_api_key);
    const data = await fetchIntervals(creds.athlete_id, apiKey, today);
    const rows = await coachEvents(userId);
    const athlete = normalizeAthlete(data.athlete, context.athlete || {});
    const checkin = context.checkin?.date === today ? context.checkin : undefined;
    const input = {
      ...data,
      events: restoreEvents(data.events, rows),
      athlete,
      plannedEvents: context.plannedEvents || [],
      season: context.season || {},
      profileWeaknesses: context.profileWeaknesses || [],
      responder: context.responder || null,
      availability: context.availability || {},
      feedback: context.feedback || {},
      checkin,
      today,
    };
    const day = computeDay(input);
    const outlook = buildOutlook({ ...input, weaknesses: day.weaknesses, weeks: 2 });
    const snapshot = buildSnapshot(day, { ftp: athlete.icu_ftp, source: 'server', outlook, activities: data.activities });
    let watch = { status: 'error' };
    try {
      if (data.eventsOk) watch = await syncToday({ userId, call: icuCall(creds.athlete_id, apiKey), day, events: data.events, rows, activities: data.activities });
      // The days after too, so the week is on the watch without opening the app.
      if (data.eventsOk) await syncAhead({ userId, call: icuCall(creds.athlete_id, apiKey), ahead: watchAhead(outlook, today), today, events: data.events, rows });
    } catch (err) { watch = { status: 'error', error: err.message }; }
    snapshot.watch = { ...watch, at: new Date().toISOString() };
    await run('UPDATE widget_snapshots SET data = ?, source = ?, updated_at = NOW() WHERE user_id = ?', [JSON.stringify(snapshot), 'server', userId]);
    await run('UPDATE widget_intervals SET last_run_at = NOW(), last_status = ?, last_error = NULL WHERE user_id = ?', ['ok', userId]);
    return { userId, status: 'ok', date: today, watch: snapshot.watch };
  } catch (err) {
    await run('UPDATE widget_intervals SET last_run_at = NOW(), last_status = ?, last_error = ? WHERE user_id = ?', ['error', String(err.message).slice(0, 500), userId]);
    return { userId, status: 'error', error: err.message };
  }
}

/** The widget asks every half hour: read the rides again at most once an hour, in the daytime. */
async function refreshIfOld(userId) {
  const row = await get('SELECT context, updated_at FROM widget_snapshots WHERE user_id = ?', [userId]);
  const old = new Date(Date.now() - 55 * 60000);
  if (row?.updated_at && new Date(row.updated_at) > old) return null;
  const tz = row?.context ? JSON.parse(row.context).tz : null;
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: tz || 'Europe/Paris' }).format(new Date()));
  if (hour < 5) return null;
  // One claim at a time, so that two requests never write the calendar together.
  const claim = await run('UPDATE widget_intervals SET last_run_at = NOW() WHERE user_id = ? AND (last_run_at IS NULL OR last_run_at < ?)', [userId, old]);
  return claim.changes ? refreshUser(userId, { force: true }) : null;
}

async function refreshAllUsers() {
  // Only users that already have a widget row (token + context from the app).
  const users = await all('SELECT i.user_id FROM widget_intervals i JOIN widget_snapshots s ON s.user_id = i.user_id');
  const results = [];
  for (const u of users) results.push(await refreshUser(u.user_id)); // sequential: gentle on Intervals.icu
  return results;
}

/** Everything the app shows, read with the key kept on the server. null when there is no key. */
async function readForApp(userId, { oldest, newest, until }) {
  const creds = await get('SELECT athlete_id, enc_api_key FROM widget_intervals WHERE user_id = ?', [userId]);
  if (!creds) return null;
  const call = icuCall(creds.athlete_id, decrypt(creds.enc_api_key));
  const soft = (p) => p.catch(() => null);
  const [wellness, activities, athlete, events, powerCurve, recentCurve, yearCurve, coachEventRows] = await Promise.all([
    call('get', '/wellness', { oldest, newest }),
    call('get', '/activities', { oldest, newest }),
    soft(call('get', '')),
    // Rows and calendar go together: without them a shortened session would pass for the plan.
    call('get', '/events', { oldest, newest: until }),
    soft(call('get', '/power-curves', { type: 'Ride', start: '2010-01-01', end: newest })),
    soft(call('get', '/power-curves', { type: 'Ride', curves: '42d' })),
    soft(call('get', '/power-curves', { type: 'Ride', curves: curveRanges(newest).join(',') })),
    coachEvents(userId),
  ]);
  return { wellness, activities, athlete, events, powerCurve, recentCurve, yearCurve, coachEvents: coachEventRows };
}

/** How two years of training blocks changed this athlete's power. Only the result leaves the server. */
async function responseFor(userId) {
  const creds = await get('SELECT athlete_id, enc_api_key FROM widget_intervals WHERE user_id = ?', [userId]);
  if (!creds) return null;
  const call = icuCall(creds.athlete_id, decrypt(creds.enc_api_key));
  const newest = dayInZone(null); const oldest = dayInZone(null, -730);
  const [activities, curves] = await Promise.all([
    call('get', '/activities', { oldest, newest }),
    call('get', '/power-curves', { type: 'Ride', curves: weekRanges(oldest, newest).join(',') }),
  ]);
  return profileFromData(activities || [], curves);
}

module.exports = { responseFor, readForApp, icuCall, refreshUser, refreshIfOld, refreshAllUsers, dayInZone };
