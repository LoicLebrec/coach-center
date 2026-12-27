/**
 * Claude connector (MCP, streamable HTTP, stateless, JSON replies).
 *
 *   POST   /api/mcp         MCP endpoint, "Authorization: Bearer <connector key>"
 *   GET    /api/mcp/key     is a key active? (app login)
 *   POST   /api/mcp/key     create or replace the key, shown once (app login)
 *   DELETE /api/mcp/key     revoke (app login)
 *
 * The key only opens these tools. It is stored hashed, and the Intervals.icu key
 * (widget_intervals, encrypted) never leaves the server.
 */
const express = require('express');
const { randomBytes, createHash } = require('crypto');
const { authMiddleware } = require('./auth');
const { get, run } = require('./db');
const { decrypt } = require('./crypto');
const { refreshUser, dayInZone, icuCall } = require('./widget-refresh');
const { coachEvents, remember, forget } = require('./watch');
const { curveRanges, profileFromData, weekRanges, weeklyHistory } = require('../_lib/daily-plan');
const { TYPES, toEvent } = require('../_lib/claude-session');

const router = express.Router();
const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const hash = (t) => createHash('sha256').update(t).digest('hex');

/* ───────────── key management (app login) ───────────── */

const guard = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (err) { res.status(500).json({ error: err.message }); }
};

router.get('/key', authMiddleware, guard(async (req, res) => {
  const row = await get('SELECT created_at, last_used_at FROM mcp_keys WHERE user_id = ?', [req.userId]);
  res.json({ enabled: !!row, createdAt: row?.created_at || null, lastUsedAt: row?.last_used_at || null });
}));

router.post('/key', authMiddleware, guard(async (req, res) => {
  if (!await get('SELECT user_id FROM widget_intervals WHERE user_id = ?', [req.userId])) {
    return res.status(400).json({ error: 'Active d’abord la mise à jour chaque matin (étape 3)' });
  }
  const key = `cc_${randomBytes(32).toString('base64url')}`;
  await run(
    `INSERT INTO mcp_keys (user_id, key_hash) VALUES (?, ?)
     ON CONFLICT (user_id) DO UPDATE SET key_hash = EXCLUDED.key_hash, created_at = NOW(), last_used_at = NULL`,
    [req.userId, hash(key)]
  );
  res.set('Cache-Control', 'no-store').json({ key });
}));

router.delete('/key', authMiddleware, guard(async (req, res) => {
  await run('DELETE FROM mcp_keys WHERE user_id = ?', [req.userId]);
  res.json({ enabled: false });
}));

/* ───────────── tools ───────────── */

const DATE = { type: 'string', description: 'Local day, YYYY-MM-DD' };
const STEP = {
  type: 'object',
  properties: {
    seconds: { type: 'number' },
    low: { type: 'number', description: 'Target, % of FTP' },
    high: { type: 'number', description: 'Upper target, % of FTP' },
    label: { type: 'string', description: 'Short label without digits' },
  },
};

const TOOLS = [
  {
    name: 'get_training',
    description: 'Fitness, fatigue, form, resting HR, HRV, sleep, rides, best powers and the session Coach Center chose today. Read this before giving training advice. Rides marked hidden came through Strava, which does not allow their details to be shared.',
    inputSchema: { type: 'object', properties: { days: { type: 'number', description: 'Days back, 7 to 180. Default 42. Above 180, up to 730: one row per week, as get_history' } } },
    annotations: { title: 'Lire l’entraînement', readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'get_history',
    description: 'Up to two years, one row per week: hours, load, rides, days off, minutes per power zone, best 5 s, 1, 5 and 20 min power, resting HR, plus the measured response to training. For long-term questions. hidden counts Strava rides whose details cannot be shared.',
    inputSchema: { type: 'object', properties: { months: { type: 'number', description: 'Months back, 3 to 24. Default 24' } } },
    annotations: { title: 'Lire l’historique', readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'get_plan',
    description: 'Planned sessions and races in the calendar. byClaude marks those that save_session wrote.',
    inputSchema: { type: 'object', properties: { from: DATE, to: DATE } },
    annotations: { title: 'Lire le plan', readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'save_session',
    description: 'Put one session, rest day or race in the calendar, then recompute the app and the phone widget. Replaces the session Claude saved earlier for that day, never one the athlete or a coach made. Agree on the plan with the athlete first.',
    inputSchema: {
      type: 'object',
      properties: {
        date: DATE,
        name: { type: 'string' },
        type: { type: 'string', enum: TYPES, description: 'Required unless race is set' },
        notes: { type: 'string', description: 'What to do and why, in plain words' },
        race: { type: 'string', enum: ['A', 'B', 'C'], description: 'Only for a race: its priority' },
        steps: {
          type: 'array',
          description: 'In order: {seconds, low, high, label}, or a set {repeat, steps}. Targets are % of FTP, 170 for a flat-out sprint.',
          items: { type: 'object', properties: { ...STEP.properties, repeat: { type: 'number' }, steps: { type: 'array', items: STEP } } },
        },
      },
      required: ['date', 'name'],
    },
    annotations: { title: 'Planifier une séance', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'delete_session',
    description: 'Remove the session that save_session wrote for a day. It cannot remove any other event.',
    inputSchema: { type: 'object', properties: { date: DATE }, required: ['date'] },
    annotations: { title: 'Retirer une séance', readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  },
];

const shift = (day, n) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));
const compact = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && v !== ''));
const round = (v, k = 1) => (v == null ? null : Math.round(v * k) / k);

async function session(userId) {
  const creds = await get('SELECT athlete_id, enc_api_key FROM widget_intervals WHERE user_id = ?', [userId]);
  if (!creds) throw new Error('Intervals.icu is not connected on the server. In Coach Center: Réglages, Widget iPhone, étape 3.');
  const row = await get('SELECT data, context FROM widget_snapshots WHERE user_id = ?', [userId]);
  const context = row?.context ? JSON.parse(row.context) : {};
  const call = icuCall(creds.athlete_id, decrypt(creds.enc_api_key));
  return { call, context, today: dayInZone(context.tz), snapshot: row?.data ? JSON.parse(row.data) : null };
}

function zones(times) {
  if (!Array.isArray(times)) return null;
  return Object.fromEntries(times.filter(t => /^Z\d$/.test(t.id) && t.secs >= 30).map(t => [t.id, Math.round(t.secs / 60)]));
}

async function removeEvent(userId, s, eventId) {
  await s.call('delete', `/events/${encodeURIComponent(eventId)}`);
  await forget(userId, eventId);
}

/** Our events of a day. The `coach:` tag marks sessions saved before coach_events existed. */
async function ownEvents(userId, s, day) {
  const events = (await s.call('get', '/events', { oldest: day, newest: day })) || [];
  const rows = await coachEvents(userId);
  const mine = events.map(e => rows.find(r => r.eventId === String(e.id))
    || ((e.tags || []).some(t => /^coach:/.test(t)) ? { eventId: String(e.id), day, kind: 'claude' } : null)).filter(Boolean);
  return { events, mine };
}

const HANDLERS = {
  async get_training(userId, a) {
    // Claude keeps an old tool list for a while after an update: a long range here gives get_history's answer.
    if (Number(a.days) > 180) return HANDLERS.get_history(userId, { months: Number(a.days) / 30.4 });
    const days = Math.min(180, Math.max(7, Math.round(Number(a.days) || 42)));
    const s = await session(userId);
    const range = { oldest: shift(s.today, -days), newest: s.today };
    const [well, acts, athlete, curves] = await Promise.all([
      s.call('get', '/wellness', range),
      s.call('get', '/activities', range),
      s.call('get', '').catch(() => null),
      s.call('get', '/power-curves', { type: 'Ride', curves: ['42d', ...curveRanges(s.today)].join(',') }).catch(() => null),
    ]);
    const ride = (athlete?.sportSettings || []).find(x => (x.types || []).some(t => /Ride/.test(t)));
    return {
      today: s.today,
      athlete: compact({ ftp: ride?.ftp, thresholdHr: ride?.lthr, maxHr: ride?.max_hr, weightKg: athlete?.icu_weight ?? athlete?.weight }),
      appDecisionToday: s.snapshot,
      wellness: (well || []).map(w => compact({
        day: w.id, fitness: round(w.ctl), fatigue: round(w.atl), form: w.ctl != null && w.atl != null ? round(w.ctl - w.atl) : null,
        restingHr: w.restingHR, hrv: w.hrv, sleepH: w.sleepSecs ? round(w.sleepSecs / 3600, 10) : null,
      })),
      activities: (acts || []).map(x => (x.source === 'STRAVA' && x.moving_time == null
        ? { day: String(x.start_date_local || '').slice(0, 10), hidden: 'Strava' }
        : compact({
          day: String(x.start_date_local || '').slice(0, 10), type: x.type, name: x.name,
          min: x.moving_time ? Math.round(x.moving_time / 60) : null, km: x.distance ? round(x.distance / 1000) : null,
          load: x.icu_training_load, normW: x.icu_weighted_avg_watts, hr: x.average_heartrate, intensityPct: round(x.icu_intensity),
          rpe: x.icu_rpe, decouplingPct: round(x.decoupling, 10), powerZoneMin: zones(x.icu_zone_times),
        }))),
      bestPower: (curves?.list || []).map(c => ({
        period: c.id,
        watts: Object.fromEntries([5, 15, 30, 60, 300, 600, 1200, 3600].map(t => [`${t}s`, (c.values || c.watts || [])[(c.secs || []).indexOf(t)]]).filter(p => p[1] != null)),
      })),
    };
  },

  async get_history(userId, a) {
    const months = Math.min(24, Math.max(3, Math.round(Number(a.months) || 24)));
    const s = await session(userId);
    const range = { oldest: shift(s.today, -Math.round(months * 30.4)), newest: s.today };
    const [acts, curves, well] = await Promise.all([
      s.call('get', '/activities', range),
      s.call('get', '/power-curves', { type: 'Ride', curves: weekRanges(range.oldest, range.newest).join(',') }),
      s.call('get', '/wellness', range).catch(() => []),
    ]);
    const p = profileFromData(acts || [], curves);
    return {
      today: s.today, weeks: weeklyHistory(acts || [], curves, well || [], range),
      response: { ready: p.ready, blocksUsed: p.blocks, blocksNeeded: p.minBlocks, traits: p.traits, scores: p.scores },
    };
  },

  async get_plan(userId, a) {
    const s = await session(userId);
    const from = isDay(a.from) ? a.from : s.today;
    const to = isDay(a.to) ? a.to : shift(from, 28);
    const events = await s.call('get', '/events', { oldest: from, newest: to });
    const ours = new Map((await coachEvents(userId)).map(r => [r.eventId, r]));
    return {
      today: s.today,
      events: (events || []).map(e => compact({
        day: String(e.start_date_local || '').slice(0, 10), kind: e.category, name: e.name, description: e.description?.slice(0, 1200),
        min: e.moving_time ? Math.round(e.moving_time / 60) : null, load: e.icu_training_load,
        byClaude: ours.get(String(e.id))?.kind === 'claude' || null,
        byApp: ours.get(String(e.id))?.kind === 'auto' || null,
        original: ours.get(String(e.id))?.base?.name,
      })),
    };
  },

  async save_session(userId, a) {
    const s = await session(userId);
    const event = toEvent(a, s.today);
    const { mine } = await ownEvents(userId, s, a.date);
    // One event per day: update the first, remove any other, start again from this plan.
    const [first, ...extra] = mine;
    const saved = first
      ? await s.call('put', `/events/${encodeURIComponent(first.eventId)}`, null, { moving_time: 0, ...event })
      : await s.call('post', '/events', null, event);
    const id = first?.eventId ?? saved?.id;
    if (id == null) throw new Error('Intervals.icu did not confirm the session');
    await remember(userId, { eventId: id, day: a.date, kind: 'claude', type: a.race ? null : a.type });
    for (const e of extra) await removeEvent(userId, s, e.eventId);
    const done = await refreshUser(userId, { force: true });
    return compact({ saved: a.date, name: event.name, min: event.moving_time ? Math.round(event.moving_time / 60) : null, load: saved?.icu_training_load, widget: done.status, watchToday: done.watch?.status });
  },

  async delete_session(userId, a) {
    if (!isDay(a.date)) throw new Error('date must be YYYY-MM-DD');
    const s = await session(userId);
    const { mine } = await ownEvents(userId, s, a.date);
    if (!mine.length) return { deleted: false, reason: 'No session saved by Claude on that day' };
    for (const e of mine) await removeEvent(userId, s, e.eventId);
    const done = await refreshUser(userId, { force: true });
    return { deleted: a.date, count: mine.length, widget: done.status };
  },
};

/* ───────────── protocol ───────────── */

async function answer(userId, msg) {
  const reply = (result) => ({ jsonrpc: '2.0', id: msg.id, result });
  const error = (code, message) => ({ jsonrpc: '2.0', id: msg?.id ?? null, error: { code, message } });
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return error(-32600, 'Invalid request');
  if (msg.id === undefined) return null; // notification
  switch (msg.method) {
    case 'initialize':
      return reply({
        protocolVersion: VERSIONS.includes(msg.params?.protocolVersion) ? msg.params.protocolVersion : VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: 'coach-center', title: 'Coach Center', version: '1.0.0' },
        instructions: 'Training data and calendar of one cyclist. Read get_training and get_plan before advising. Write to the calendar only what the athlete agreed to.',
      });
    case 'ping': return reply({});
    case 'tools/list': return reply({ tools: TOOLS });
    case 'tools/call': {
      const name = msg.params?.name;
      if (!Object.prototype.hasOwnProperty.call(HANDLERS, name)) return error(-32602, 'Unknown tool');
      try {
        const out = await HANDLERS[name](userId, msg.params.arguments || {});
        return reply({ content: [{ type: 'text', text: JSON.stringify(out) }] });
      } catch (err) {
        return reply({ isError: true, content: [{ type: 'text', text: err.message }] });
      }
    }
    default: return error(-32601, 'Method not found');
  }
}

router.post('/', async (req, res) => {
  try {
    const key = /^Bearer (\S+)$/i.exec(req.headers.authorization || '')?.[1];
    const row = key && await get('SELECT user_id FROM mcp_keys WHERE key_hash = ?', [hash(key)]);
    if (!row) return res.status(401).set('WWW-Authenticate', 'Bearer').json({ error: 'Invalid key' });
    await run('UPDATE mcp_keys SET last_used_at = NOW() WHERE user_id = ?', [row.user_id]);
    const out = await answer(row.user_id, req.body);
    res.set('Cache-Control', 'no-store');
    if (!out) return res.status(202).end();
    res.json(out);
  } catch {
    res.status(500).json({ jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Internal error' } });
  }
});
// Stateless: no server-sent stream, no session to end.
router.all('/', (_req, res) => res.status(405).set('Allow', 'POST').end());

module.exports = router;
