/**
 * Which of the races in the calendar to ride, so that rest and the main goals come first.
 *
 * The far calendar gives stable answers (spacing, weekends in a row, distance to a goal). The state
 * of the last days only speaks from two days before the race. The athlete's own answer always wins.
 * Spacing: markers of muscle damage are still raised 72 h after a 130 km race (Rodrigues 2016).
 * The number of weekends in a row is a coaching choice, not a measured limit.
 */
import { num } from './number';
import { readSleep } from './sleep';

const dayOf = (e) => String(e?.start_date_local || e?.date || '').slice(0, 10);
const at = (k) => Date.parse(`${k}T12:00:00Z`);
const diff = (a, b) => Math.round((at(b) - at(a)) / 86400000);
const add = (k, n) => new Date(at(k) + n * 86400000).toISOString().slice(0, 10);
const monday = (k) => add(k, -((new Date(at(k)).getUTCDay() + 6) % 7));
const prio = (e) => (/^[ABC]$/.test(e?.priority || '') ? e.priority : /RACE_([ABC])/i.exec(e?.category || '')?.[1]?.toUpperCase() || 'B');
const RANK = { A: 3, B: 2, C: 1 };
const nameOf = (e) => e.name || e.title || 'la course';

/** Signs that the last days weigh: { signs: [text], sick }. */
export function tiredness({ wellness = [], checkin = {}, today }) {
  const w = wellness.filter(x => x.id && x.id <= today).sort((a, b) => a.id.localeCompare(b.id));
  const last = [...w].reverse().find(x => num(x.icu_ctl ?? x.ctl) != null); const signs = [];
  const form = last && diff(last.id, today) <= 3 ? num(last.icu_ctl ?? last.ctl) - num(last.icu_atl ?? last.atl) : null;
  if (form != null && form <= -20) signs.push(`ta fatigue est haute (forme ${Math.round(form)})`);
  const hr = (from, to) => w.filter(x => num(x.restingHR) && diff(x.id, today) >= from && diff(x.id, today) <= to).map(x => num(x.restingHR));
  const mean = (l) => l.reduce((s, x) => s + x, 0) / l.length; const now = hr(0, 1); const base = hr(3, 30);
  if (now.length && base.length >= 10 && mean(now) - mean(base) >= 5) signs.push(`ton pouls de repos est à ${Math.round(mean(now))}, contre ${Math.round(mean(base))} d’habitude`);
  const sleep = readSleep(wellness, today);
  if (checkin.sleep !== 'good' && sleep.delta <= -28) signs.push('tu as très peu dormi');
  if (checkin.legs === 'heavy') signs.push('tu as les jambes lourdes');
  return { signs, sick: !!checkin.sick };
}

/**
 * races: every race event, past and coming. answers: { day: 'run' | 'skip' } given by the athlete.
 * Returns one row per coming race: { date, name, priority, go, reason, by: 'app' | 'you', soon }.
 */
export function chooseRaces({ races = [], activities = [], wellness = [], checkin = {}, answers = {}, today }) {
  const sorted = [...races].sort((a, b) => dayOf(a).localeCompare(dayOf(b)) || RANK[prio(b)] - RANK[prio(a)]);
  const rode = new Set(activities.filter(a => (num(a.moving_time) || 0) >= 900).map(dayOf));
  const past = sorted.filter(r => dayOf(r) < today && dayOf(r) >= add(today, -35) && rode.has(dayOf(r)));
  const rows = sorted.filter(r => dayOf(r) >= today).map(r => {
    const date = dayOf(r); const said = answers[date];
    return { date, name: nameOf(r), priority: prio(r), go: said !== 'skip', by: said ? 'you' : 'app', reason: said === 'skip' ? 'Tu as choisi de ne pas la courir.' : said === 'run' ? 'Tu as choisi de la courir.' : null, soon: diff(today, date) <= 2 };
  });
  const free = (r) => r.go && r.by === 'app' && r.priority !== 'A';
  const no = (r, reason) => { r.go = false; r.reason = reason; };
  const goals = rows.filter(r => r.go && r.priority === 'A');

  // 1. Fresh for the goal, rested after it.
  for (const r of rows.filter(free)) {
    const g = goals.find(x => diff(r.date, x.date) >= 0 && diff(r.date, x.date) <= 6 && x !== r);
    if (g) { no(r, `Trop près de ${g.name}, ton objectif : garde ta fraîcheur.`); continue; }
    const p = [...past.filter(x => prio(x) === 'A').map(x => ({ date: dayOf(x), name: nameOf(x) })), ...goals].find(x => diff(x.date, r.date) >= 1 && diff(x.date, r.date) <= 4);
    if (p) no(r, `Juste après ${p.name} : récupère d’abord.`);
  }
  // 2. Three days at least between two races: the more important one stays.
  for (let i = 0; i < rows.length; i++) {
    const b = rows[i]; if (!b.go) continue;
    const before = past.map(x => ({ date: dayOf(x), name: nameOf(x), done: true })).concat(rows.slice(0, i).filter(x => x.go)).filter(x => diff(x.date, b.date) < 3).pop();
    if (!before) continue;
    if (!before.done && free(before) && RANK[b.priority] > RANK[before.priority]) no(before, `Moins de 3 jours avant ${b.name}, plus importante pour toi.`);
    else if (free(b)) no(b, `Moins de 3 jours après ${before.name} : tu n’aurais pas récupéré.`);
    else if (!before.done && free(before)) no(before, `Moins de 3 jours avant ${b.name}.`);
  }
  // 3. No more than three weeks of racing in a row: the least important race gives way.
  const weeksPast = new Set(past.map(x => monday(dayOf(x))));
  for (let guard = 0; guard < 60; guard++) {
    const by = new Map(); rows.filter(r => r.go).forEach(r => { const m = monday(r.date); by.set(m, [...(by.get(m) || []), r]); });
    const raced = (m) => by.has(m) || weeksPast.has(m);
    const run = [...by.keys()].sort().map(m => [m, add(m, 7), add(m, 14), add(m, 21)]).concat([...weeksPast].sort().map(m => [m, add(m, 7), add(m, 14), add(m, 21)]))
      .filter(w => w.every(raced)).sort((a, b) => a[0].localeCompare(b[0]))
      .map(w => w.filter(m => by.has(m) && by.get(m).every(free)))
      .find(w => w.length);
    if (!run) break;
    const weight = (m) => Math.max(...by.get(m).map(r => RANK[r.priority]));
    // Least important first; between equals the latest, so what is already decided stays.
    const pick = [...run].sort((a, b) => weight(a) - weight(b) || b.localeCompare(a))[0];
    by.get(pick).forEach(r => no(r, 'Quatre semaines de course à la suite : celle-ci laisse la place au repos et au travail de fond.'));
  }
  // 4. The last two days.
  const { signs, sick } = tiredness({ wellness, checkin, today });
  for (const r of rows.filter(x => x.soon && x.go && x.by === 'app')) {
    if (sick) no(r, 'Tu es malade ou tu as mal : ne cours pas.');
    else if (r.priority !== 'A' && (signs.length >= 2 || (signs.length === 1 && r.priority === 'C'))) no(r, `Repose-toi : ${signs.join(', et ')}.`);
    else if (signs.length) r.reason = `Tu peux courir, mais ${signs.join(', et ')} : pars prudemment.`;
  }
  rows.filter(r => r.go && !r.reason).forEach(r => { r.reason = r.priority === 'A' ? 'C’est ton objectif.' : r.priority === 'C' ? 'Cours-la pour t’entraîner, sans regarder le résultat.' : 'Bien placée dans ton plan.'; });
  return rows;
}
