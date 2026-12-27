/**
 * Sessions written by Claude (api/_server/mcp.js) live in the Intervals.icu calendar, one per
 * day, as standard workout text, so they also reach the bike computer.
 */
const UID_PREFIX = 'coach-claude-';
const TYPES = ['rest', 'recovery', 'endurance', 'durability', 'tempo', 'force', 'sweetspot', 'threshold', 'vo2', 'anaerobic', 'sprint', 'race_sim', 'openers', 'test'];

const fail = (msg) => { throw new Error(msg); };
const int = (v, min, max, name) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) fail(`${name} must be between ${min} and ${max}`);
  return Math.round(n);
};
const oneLine = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

function duration(secs) {
  const h = Math.floor(secs / 3600), m = Math.floor((secs % 3600) / 60), s = secs % 60;
  return `${h ? `${h}h` : ''}${m ? `${m}m` : ''}${s ? `${s}s` : ''}`;
}

function stepLine(step) {
  const secs = int(step.seconds, 5, 6 * 3600, 'seconds');
  const low = int(step.low, 30, 250, 'low');
  const high = int(step.high ?? step.low, low, 250, 'high');
  // Digits in a label could be read as a duration or a target.
  const label = oneLine(step.label, 30).replace(/[\d%]/g, '').replace(/\s+/g, ' ').trim();
  return { secs, text: `- ${label ? `${label} ` : ''}${duration(secs)} ${low === high ? low : `${low}-${high}`}%` };
}

/** steps: [{ seconds, low, high?, label? } | { repeat, steps: [...] }], targets in % of FTP. */
function stepsToText(steps) {
  if (!Array.isArray(steps) || steps.length > 40) fail('steps must be a list of at most 40 items');
  const out = [];
  let total = 0, inSet = false;
  for (const s of steps) {
    if (s.repeat != null) {
      const n = int(s.repeat, 2, 60, 'repeat');
      if (!Array.isArray(s.steps) || !s.steps.length || s.steps.length > 10) fail('a repeat needs 1 to 10 steps');
      const lines = s.steps.map(stepLine);
      out.push('', `${n}x`, ...lines.map(l => l.text));
      total += n * lines.reduce((t, l) => t + l.secs, 0);
      inSet = true;
    } else {
      const l = stepLine(s);
      if (inSet) out.push('');
      out.push(l.text);
      total += l.secs;
      inSet = false;
    }
  }
  if (total > 10 * 3600) fail('a session lasts 10 hours at most');
  return { text: out.join('\n').trim(), seconds: total };
}

/** Checked tool input → Intervals.icu event. */
function toEvent(a, today) {
  const date = String(a.date || '');
  const day = new Date(`${date}T12:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== date) fail('date must be YYYY-MM-DD');
  const ahead = Math.round((day - new Date(`${today}T12:00:00Z`)) / 86400000);
  if (ahead < 0 || ahead > 180) fail('date must be from today to 180 days ahead');
  const name = oneLine(a.name, 80) || fail('name is required');
  const race = a.race ? String(a.race).toUpperCase() : null;
  if (race && !['A', 'B', 'C'].includes(race)) fail('race must be A, B or C');
  if (!race && !TYPES.includes(a.type)) fail(`type must be one of ${TYPES.join(', ')}`);
  const rest = a.type === 'rest';
  const { text, seconds } = race || rest ? { text: '', seconds: 0 } : stepsToText(a.steps || []);
  if (!race && !rest && !seconds) fail('steps are required, except for a rest day or a race');
  // Notes come first, with no leading dash or "5x" that Intervals.icu would read as a step.
  const notes = String(a.notes || '').slice(0, 600).split('\n').map(l => l.replace(/^[\s\-*•]+/, '').replace(/^(\d+)\s*x\b/i, '$1 ×').trim()).filter(Boolean).join('\n');
  return {
    uid: UID_PREFIX + date,
    category: race ? `RACE_${race}` : 'WORKOUT',
    type: 'Ride',
    start_date_local: `${date}T00:00:00`,
    name,
    description: [notes, text].filter(Boolean).join('\n\n'),
    ...(seconds ? { moving_time: seconds } : {}),
    tags: race ? [] : [`coach:${a.type}`],
  };
}

module.exports = { UID_PREFIX, TYPES, toEvent, stepsToText };
