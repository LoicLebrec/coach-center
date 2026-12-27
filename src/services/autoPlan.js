/**
 * The plan, built from the athlete's own data. No fixed week, no LLM:
 *   races       → which season it is, when to ease off, when to break;
 *   real weeks  → how much load, which days, how long;
 *   best powers → what to work on, and the race course (GPX) when there is one;
 *   what was held or missed → the level of the next session (rideFeedbackRules).
 * Anything assumed is listed in `assumptions`, never hidden.
 */
import { isHardActivity, estimateTss } from './coachEngine';
import { num } from './number';
import { weakPoint } from './personal';
import { powerGap } from './powerReading';

const key = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const at = (k) => new Date(`${k}T12:00:00`);
const add = (k, n) => { const d = at(k); d.setDate(d.getDate() + n); return key(d); };
const diff = (a, b) => Math.round((at(b) - at(a)) / 86400000);
const dow = (k) => (at(k).getDay() + 6) % 7;
const monday = (k) => add(k, -dow(k));
const dayOf = (a) => String(a?.start_date_local || a?.date || '').slice(0, 10);
const sum = (xs) => xs.reduce((s, x) => s + x, 0);
const mean = (xs) => (xs.length ? sum(xs) / xs.length : 0);
const quant = (xs, q) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const r15 = (m) => Math.round(m / 15) * 15;
const dateFr = (k) => at(k).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' }).replace(/^1 /, '1er ');

const CX = /\bcx\b|cyclo.?cross/i;
const HARD = ['threshold', 'vo2', 'anaerobic', 'sprint', 'race_sim', 'sweetspot', 'force', 'test', 'race'];
const EASY_RATE = 42; // load per hour of real endurance

export const FOCUS_TEXT = {
  sprint: 'sprints et relances', anaerobic: 'efforts d’une minute', vo2: 'efforts de 3 à 5 minutes', threshold: 'efforts longs au seuil',
  race_sim: 'relances comme en course', tempo: 'rythme soutenu', sweetspot: 'juste sous le seuil', starts: 'départs', durability: 'efforts en fin de sortie longue', lit: 'sprints longs dans du facile',
};
const FAMILIES = {
  vo2: ['ronnestad', 'vo2-faststart', 'vo2-long'], anaerobic: ['microbursts', 'anaerobic'], threshold: ['over-under', 'norwegian', 'threshold'],
  durability: ['durability'], lit: ['lit-sprints'],
  sprint: ['rsa', 'sprint-pmax'], starts: ['standing-starts'], race_sim: ['race-sim', 'breakaway'], sweetspot: ['sweetspot'], tempo: ['tempo-bursts', 'tempo'],
};
const TYPE_OF = { starts: 'sprint', lit: 'sprint' };

export const priorityOf = (e) => (/^[ABC]$/.test(e?.priority || '') ? e.priority : /RACE_([ABC])/i.exec(e?.category || '')?.[1]?.toUpperCase() || 'B');
export const disciplineOf = (e) => e?.discipline || (CX.test(`${e?.name || ''} ${e?.title || ''} ${e?.description || ''} ${e?.notes || ''}`) ? 'cx' : 'road');

/** What the athlete really does, over the last 8 complete weeks. */
export function readHabits(activities, today) {
  const acts = activities.filter(a => { const d = dayOf(a); return d && d < today && d >= add(today, -120); });
  const m0 = monday(today);
  const load = (from, to) => sum(acts.filter(a => dayOf(a) >= from && dayOf(a) <= to).map(a => num(a.icu_training_load) || 0));
  const weeks = Array.from({ length: 8 }, (_, i) => { const s = add(m0, -7 * (i + 1)); return { start: s, load: load(s, add(s, 6)) }; });
  const typical = quant(weeks.map(w => w.load), 0.5);
  // Weeks off (illness, travel) say nothing about the usual days.
  const real = weeks.filter(w => w.load >= typical * 0.5 && w.load > 0);
  const days = Array.from({ length: 7 }, () => ({ ridden: 0, minutes: [], hard: 0 }));
  real.forEach(w => {
    for (let i = 0; i < 7; i++) {
      const l = acts.filter(a => dayOf(a) === add(w.start, i)); const min = sum(l.map(a => (num(a.moving_time) || 0) / 60));
      if (min >= 20) { days[i].ridden++; days[i].minutes.push(min); if (l.some(isHardActivity)) days[i].hard++; }
    }
  });
  const n = real.length;
  const recent = load(add(today, -28), add(today, -1)) / 4;
  let best = 0; // best 4 weeks in a row lately = what the athlete has shown to absorb
  for (let i = 28; i <= 119; i += 7) best = Math.max(best, load(add(today, -i), add(today, -i + 27)) / 4);
  return {
    weeks: n, recent: Math.round(recent), best: Math.round(best), days: days.map(d => ({
      share: n ? d.ridden / n : 0.7, hard: n ? d.hard / n : 0,
      minutes: d.minutes.length >= 2 ? clamp(r15(quant(d.minutes, 0.7)), 45, 300) : n >= 4 ? 60 : 90,
      long: d.minutes.length ? clamp(r15(Math.max(...d.minutes) * 0.85), 60, 300) : 120,
    })),
    perWeek: n ? clamp(Math.round(sum(days.map(d => d.ridden)) / n), 3, 6) : 5,
  };
}

/** Season blocks from the races, else from stated assumptions. */
function readSeason({ races, past, activities, today }) {
  const assumptions = [];
  const month = at(today).getMonth() + 1;
  const cxNow = races.some(r => disciplineOf(r) === 'cx') || ((month >= 9 || month <= 2)
    && (past.some(r => disciplineOf(r) === 'cx') || activities.filter(a => dayOf(a) >= add(today, -70) && (/cyclocross/i.test(a.type || '') || CX.test(a.name || ''))).length >= 2));
  let cxEnd = null;
  if (cxNow) {
    const cx = races.filter(r => disciplineOf(r) === 'cx');
    const goalLast = cx.length && priorityOf(cx[cx.length - 1]) === 'A';
    if (goalLast) cxEnd = dayOf(cx[cx.length - 1]);
    else {
      // One small race in the calendar does not say the season stops there.
      const known = cx.length ? dayOf(cx[cx.length - 1]) : null;
      const y = month >= 9 ? at(today).getFullYear() + 1 : at(today).getFullYear();
      let end = `${y}-01-31`; end = add(end, -((dow(end) + 1) % 7));
      if (known && known >= end) cxEnd = known;
      else if (end >= today) { cxEnd = end; assumptions.push(known ? `Je compte sur une fin de saison de cyclo-cross le ${dateFr(end)}. Si ta dernière course est avant, note-la comme objectif.` : `Aucune course de cyclo-cross à venir : je compte sur une fin de saison le ${dateFr(end)}.`); }
    }
  }
  // The season just ended: without this the break and the weeks after it would vanish the next day.
  const lastCx = past.filter(r => disciplineOf(r) === 'cx').map(dayOf).pop();
  if (!cxEnd && month <= 4 && (cxNow || lastCx)) {
    const y = at(today).getFullYear(); let end = `${y}-01-31`; end = add(end, -((dow(end) + 1) % 7));
    if (end < today) cxEnd = lastCx && lastCx > end ? lastCx : end;
  }
  const road = races.filter(r => disciplineOf(r) !== 'cx' && (!cxEnd || dayOf(r) > cxEnd));
  let roadStart = road.length ? dayOf(road[0]) : null;
  if (!roadStart && (month >= 10 || month <= 2)) {
    let d = `${month >= 10 ? at(today).getFullYear() + 1 : at(today).getFullYear()}-03-01`; d = add(d, (6 - dow(d)) % 7);
    if (d > today) { roadStart = d; assumptions.push(`Aucune course sur route : je prépare une reprise vers le ${dateFr(d)}.`); }
  }
  return { cxEnd, roadStart, assumptions };
}

function phaseFor(start, { cxEnd, roadStart }) {
  if (cxEnd && start <= cxEnd) return { phase: 'competition', season: 'cx', label: 'Cyclo-cross' };
  if (cxEnd && start <= add(cxEnd, 7)) return { phase: 'transition', season: 'break', label: 'Coupure' };
  if (roadStart) {
    const w = diff(start, roadStart) / 7;
    if (w > 8) return { phase: 'base', season: 'road', label: 'Fond' };
    if (w >= 1) return { phase: 'build', season: 'road', label: 'Construction' };
    return { phase: 'competition', season: 'road', label: 'Courses sur route' };
  }
  const m = at(start).getMonth() + 1;
  if (m === 10) return { phase: 'transition', season: 'break', label: 'Coupure' };
  if (m >= 11 || m === 1) return { phase: 'base', season: 'road', label: 'Fond' };
  if (m <= 3) return { phase: 'build', season: 'road', label: 'Construction' };
  return { phase: 'competition', season: 'road', label: 'Route' };
}

/** Two focuses for the week: what the athlete lacks (or the course asks), and what the discipline asks. */
function focuses(ph, i, weak, course, roadSoon) {
  const first = course?.demand || weak;
  if (ph.season === 'break') return ['lit'];
  // Road season close behind: one week in two, the second session already prepares it.
  if (ph.season === 'cx') return [first || 'vo2', (roadSoon ? ['starts', 'threshold', 'anaerobic', 'threshold'] : ['starts', 'anaerobic', 'race_sim'])[i % (roadSoon ? 4 : 3)]].map((f, k, l) => (k && f === l[0] ? 'starts' : f));
  if (ph.phase === 'base') return [i % 2 ? 'sweetspot' : 'tempo', first === 'vo2' || first === 'anaerobic' ? first : 'sprint'];
  // Every other week the second session comes tired, at the end of the long ride.
  if (ph.phase === 'build') return [i % 2 ? 'threshold' : first && first !== 'threshold' ? first : 'vo2', i % 2 ? 'durability' : 'threshold'];
  return [first || 'vo2', 'race_sim'];
}

/** Best days for the hard sessions: two days apart, clear of races, where there is time. */
function placeKeys(days, count, blocked) {
  const free = days.filter(d => d.open && !d.fixed && d.cap >= 45);
  const ok = (d, others) => ![...others, ...blocked].some(b => Math.abs(diff(b.date, d.date)) < (b.gap || 2));
  const score = (d) => Math.min(d.cap, 90) / 90 + d.hardShare * 0.6 + d.share * 0.5;
  let best = []; let bestScore = -1;
  const walk = (from, picked, s) => {
    if (picked.length > best.length || (picked.length === best.length && s > bestScore)) { best = picked; bestScore = s; }
    if (picked.length === count) return;
    for (let i = from; i < free.length; i++) if (ok(free[i], picked)) walk(i + 1, [...picked, free[i]], s + score(free[i]) + (picked.length ? Math.min(3, diff(picked[picked.length - 1].date, free[i].date)) * 0.15 : 0));
  };
  walk(0, [], 0);
  return best;
}

/**
 * events: merged calendar (races and sessions planned by someone). availability: { day: { off } | { minutes } }.
 * power: powerNow() rows [{ secs, pct, now, best }]. Returns { weeks: [{ start, state, days, load, … }], habits, assumptions }.
 */
export function autoPlan({ activities = [], wellness = [], events = [], skipped = [], availability = {}, power = [], reading = null, responder = null, shock = false, today, weeks: count = 4 }) {
  const isRaceEv = (e) => { const k = String(e?.kind || e?.category || '').toLowerCase(); return k === 'race' || k.startsWith('race_'); };
  const allRaces = events.filter(isRaceEv).sort((a, b) => dayOf(a).localeCompare(dayOf(b)));
  const races = allRaces.filter(r => dayOf(r) >= today); const past = allRaces.filter(r => dayOf(r) < today && dayOf(r) >= add(today, -90));
  const planned = new Map(events.filter(e => !isRaceEv(e) && dayOf(e) >= today).map(e => [dayOf(e), e]));
  const habits = readHabits(activities, today);
  const { cxEnd, roadStart, assumptions } = readSeason({
    // A race left out still says when the season runs.
    races: [...races, ...skipped].sort((a, b) => dayOf(a).localeCompare(dayOf(b))), past, activities, today,
  });
  if (habits.weeks < 3) assumptions.push('Moins de 3 semaines de sorties : le volume est prudent et s’ajustera.');

  const w = wellness.filter(x => x?.id && x.id < today).sort((a, b) => a.id.localeCompare(b.id)).pop();
  const ctl = num(w?.icu_ctl ?? w?.ctl) || habits.recent / 7 || 30;
  const hold = ctl * 7;
  const gap = powerGap(reading);
  const point = gap ? { reason: null } : weakPoint(power, activities, today);
  const weakest = gap ? gap.weakest && { ...gap.weakest, now: gap.weakest.judged, best: gap.weakest.usual } : point.weakest;
  if (gap && reading.thin) assumptions.push(`Depuis 6 semaines, ${reading.cover.measured} de tes ${reading.cover.rides} sorties ont la puissance : je regarde aussi tes courbes des 6 semaines d’avant.`);
  if (point.reason === 'unmeasured' && power.length) assumptions.push(`Depuis 6 semaines, ${point.measured} de tes ${point.rides} sorties ont la puissance : c’est trop peu pour trouver un point faible. Le plan suit les besoins de ta discipline.`);
  const weak = weakest ? { 5: 'sprint', 60: 'anaerobic', 300: 'vo2', 1200: 'threshold' }[weakest.secs] : null;
  // Measured response to past blocks (responderProfile): more or less volume, intensity, rest than most.
  const resp = { volume: responder?.volume || 0, intensity: responder?.intensity || 0, rest: responder?.rest || 0 };
  const level0 = clamp((ctl < 40 ? 1 : ctl < 70 ? 2 : 3) + resp.intensity, 1, 4);
  if (resp.rest) habits.perWeek = clamp(habits.perWeek - resp.rest, 3, 6);

  const m0 = monday(today);
  const doneIn = (from, to) => activities.filter(a => dayOf(a) >= from && dayOf(a) <= to);
  const loadOf = (l) => sum(l.map(a => num(a.icu_training_load) || 0));
  // Weeks in a row that really loaded: easing off is earned, not scheduled.
  let streak = 0;
  for (let i = 1; i <= 3 && loadOf(doneIn(add(m0, -7 * i), add(m0, -7 * i + 6))) >= hold * 0.98; i++) streak++;
  let prev = Math.max(habits.recent, hold * 0.7); let phaseWeeks = 0; let lastSeason = null; let sinceLight = -1; let mesos = 0; const ceiling = Math.max(habits.best * 1.05, hold);
  const lastHard = [...new Set(activities.filter(a => dayOf(a) < today && isHardActivity(a)).map(dayOf))].sort().pop() || null;

  // The long ride may grow towards what was really ridden these last four months, a quarter of an hour at a time.
  const longest = clamp(r15(Math.max(0, ...activities.filter(a => dayOf(a) >= add(today, -120) && /ride/i.test(a.type || '')).map(a => (num(a.moving_time) || 0) / 60)) * 0.9), 90, 210);
  // Read again each week from the two longest rides of the last four weeks; one big day out does not set the bar.
  const [l1 = 0, l2 = 0] = activities.filter(a => dayOf(a) >= add(today, -28) && dayOf(a) < today && /ride/i.test(a.type || '')).map(a => (num(a.moving_time) || 0) / 60).sort((a, b) => b - a);
  const usualLong = r15(Math.min((l1 + l2) / 2, l2 + 30));
  let grown = 0;

  const out = [];
  for (let i = 0; i < count; i++) {
    const start = add(m0, 7 * i); const end = add(start, 6);
    const ph = phaseFor(start, { cxEnd, roadStart });
    // Weeks since this phase really began, so that the plan is the same whichever day it is computed.
    let phaseWeek = 0; while (phaseWeek < 30 && phaseFor(add(start, -7 * (phaseWeek + 1)), { cxEnd, roadStart }).label === ph.label) phaseWeek++;
    // A phase with no known start (cyclo-cross): count calendar weeks, so the focus still changes every week.
    if (phaseWeek === 30) phaseWeek = 30 + Math.round(Date.parse(`${start}T00:00:00Z`) / (7 * 86400000)) % 1000;
    if (ph.label !== lastSeason) { phaseWeeks = 0; lastSeason = ph.label; sinceLight = -1; mesos = 0; }
    const wkRaces = races.filter(r => dayOf(r) >= start && dayOf(r) <= end);
    const main = wkRaces.some(r => priorityOf(r) === 'A');
    const rest = !main && ph.season !== 'break' && streak >= 3;
    const roadSoon = ph.season === 'cx' && roadStart && diff(start, roadStart) <= 70;
    // A full stop costs fitness when the road season starts within weeks: an easy week does the job.
    const bridge = ph.season === 'break' && roadStart && diff(cxEnd, roadStart) <= 49;
    const raceIn = (d) => races.some(r => dayOf(r) >= start && dayOf(r) <= add(start, d));
    // One concentrated block, only in construction, on a solid base, far from any race.
    const block = shock && ph.phase === 'build' && phaseWeek === 1 && ctl >= 45 && habits.weeks >= 5 && !raceIn(20) && !wkRaces.length;
    const recovering = i ? out[i - 1].kind === 'shock' : shock && ph.phase === 'build' && phaseWeek === 2 && new Set(doneIn(add(start, -7), add(start, -1)).filter(isHardActivity).map(dayOf)).size >= 3;
    const kind = ph.season === 'break' ? 'break' : main ? 'race' : block ? 'shock' : rest || recovering ? 'light' : 'load';
    // +6 % a week from what is really done, never above what was shown to be absorbed.
    const grow = Math.min(Math.max(prev, hold * 0.95) * (1.06 + 0.02 * resp.volume), prev * 1.1, ceiling);
    let load = kind === 'break' ? prev * (bridge ? 0.6 : 0.45) : kind === 'race' ? prev * 0.75 : kind === 'light' ? prev * 0.65 : kind === 'shock' ? prev * 0.6 : grow;
    // Only a week that holds or raises fitness counts towards an easy one.
    if (kind === 'load') { prev = grow; if (grow >= hold * 0.98) streak++; sinceLight++; } else { streak = 0; if (!['break', 'shock'].includes(kind) && sinceLight > 0) mesos++; sinceLight = kind === 'break' ? 0 : -1; }

    const next = races.find(r => dayOf(r) >= start && dayOf(r) <= add(start, 35));
    const course = races.find(r => dayOf(r) >= start && dayOf(r) <= add(start, 35) && r.raceProfile?.demand);
    const focus = kind === 'shock' ? ['vo2'] : focuses(ph, phaseWeek, weak, course?.raceProfile, roadSoon);

    const days = Array.from({ length: 7 }, (_, k) => {
      const date = add(start, k); const h = habits.days[k]; const a = availability[date]; const race = wkRaces.find(r => dayOf(r) === date);
      const ev = planned.get(date); const done = date < today ? doneIn(date, date) : [];
      const d = { date, share: h.share, hardShare: h.hard, cap: a?.off ? 0 : num(a?.minutes) || h.minutes, long: a?.off ? 0 : num(a?.minutes) || Math.max(h.long, h.minutes), capped: num(a?.minutes) || null, open: date >= today && !a?.off && !race, type: 'rest', minutes: 0 };
      if (a?.off) d.unavailable = true;
      if (date < today) {
        const min = Math.round(sum(done.map(x => (num(x.moving_time) || 0) / 60)));
        return { ...d, past: true, type: min < 20 ? 'rest' : done.some(isHardActivity) ? 'race_sim' : 'endurance', minutes: min, tss: Math.round(loadOf(done)), source: 'done', hard: done.some(isHardActivity) };
      }
      if (race) return { ...d, type: 'race', race: true, priority: priorityOf(race), tss: 70, source: 'race' };
      if (ev) {
        const blocks = ev.workoutBlocks || []; const type = ev.trainingType || (blocks.length ? 'endurance' : 'rest');
        return { ...d, fixed: true, type, minutes: Math.round(sum(blocks.map(b => Number(b.durationMin) || 0))) || num(ev.durationMin) || 0, tss: estimateTss(blocks), source: 'planned' };
      }
      return d;
    });

    const near = races.filter(r => dayOf(r) > end && dayOf(r) <= add(end, 3));
    const blocked = [
      ...days.filter(d => d.race).map(d => ({ date: d.date, gap: d.priority === 'A' ? 3 : 2 })), ...near.map(r => ({ date: dayOf(r), gap: priorityOf(r) === 'A' ? 3 : 2 })),
      ...days.filter(d => (d.fixed || d.past) && (d.hard || HARD.includes(d.type))).map(d => ({ date: d.date })), ...(lastHard ? [{ date: lastHard }] : []),
    ];
    const prevDays = out[i - 1]?.days || []; prevDays.filter(d => HARD.includes(d.type)).slice(-1).forEach(d => blocked.push({ date: d.date }));
    const already = days.filter(d => (d.fixed || d.past) && (d.hard || HARD.includes(d.type))).length;
    const want = kind === 'shock' ? 4 : kind === 'break' ? 1 : kind === 'load' ? (wkRaces.length > 1 ? 1 : 2) : 1;
    // Count from today when the week is half gone: no cramming two sessions into three days.
    const left = days.filter(d => d.date >= today).length;
    let keys;
    if (kind === 'shock') {
      // 4 sessions in 6 days (the studies use 5), a day off in the middle.
      const at4 = [1, 2, 4, 5].map(k => days[k]).filter(d => d.cap >= 45 && (d.past || (d.open && !d.fixed)));
      keys = at4.length >= 3 ? at4.filter(d => !d.past) : placeKeys(days, 2, blocked);
    } else {
      const n = Math.max(0, Math.min(want - already, left <= 3 ? 1 : 2));
      keys = placeKeys(days, n, blocked);
      // The day with the most time belongs to the long ride, unless the hard sessions fit nowhere else.
      const roomy = kind === 'load' && !focus.includes('durability') && [...days].filter(d => d.open && !d.fixed && d.long >= (roadSoon || ph.phase === 'build' ? 90 : 120)).sort((a, b) => b.long - a.long)[0];
      if (roomy && keys.includes(roomy)) {
        const other = placeKeys(days.filter(d => d !== roomy), n, blocked);
        if (other.length === keys.length) keys = other;
      }
    }
    const order = keys.map((_, k) => focus[(already + k) % Math.max(1, focus.length)] || 'vo2');
    // Efforts on tired legs need the day with the most time.
    if (order.length === 2 && order[1] === 'durability' && keys[0].long > keys[1].long) order.reverse();
    keys.forEach((d, k) => {
      let f = order[k];
      if (f === 'durability' && d.long < 120) f = weak && weak !== 'threshold' ? weak : 'vo2';
      const fam = FAMILIES[f] || [];
      d.type = TYPE_OF[f] || f; d.family = fam[Math.floor(phaseWeek / 3) % Math.max(1, fam.length)] || null; d.focus = f;
      d.level = clamp(level0 + mesos + (kind === 'load' ? Math.min(2, Math.max(0, sinceLight)) : -1), 1, 5);
      if (kind === 'shock') { d.family = 'ronnestad'; d.level = 1; d.kept = true; }
      else if (f === 'vo2') d.family = ph.season === 'cx' ? 'ronnestad' : phaseWeek % 2 ? 'vo2-faststart' : 'ronnestad';
      const most = f === 'durability' ? Math.min(d.long, 180) : 90;
      d.minutes = clamp(f === 'durability' ? most : Math.min(d.cap, most), 45, most); if (kind === 'shock') d.minutes = Math.min(d.minutes, 60);
      d.tss = Math.round((d.minutes / 60) * (f === 'durability' ? 50 : 58));
      d.reason = kind === 'shock' ? 'Bloc concentré : beaucoup d’intensité sur 6 jours, puis une semaine légère pour en profiter.'
        : kind === 'break' ? 'Quelques sprints dans du facile suffisent à garder ta puissance pendant la coupure.'
        : f === 'durability' ? 'Des efforts quand tu es déjà fatigué, comme en fin de course.'
        : f === course?.raceProfile?.demand ? `Le parcours de ${course.name || course.title} demande des ${FOCUS_TEXT[f]}.`
        : f === weak ? `Tes ${weakest.secs >= 60 ? `${weakest.secs / 60} min` : `${weakest.secs} s`} sont en retard sur le reste de ta courbe : ${weakest.now} W${gap ? '' : ' ces 6 dernières semaines'}, contre ${weakest.best} W ${gap ? 'd’habitude' : 'sur un an'}.`
          : ph.season === 'cx' ? (f === 'threshold' ? 'La route arrive : des efforts longs, un peu chaque quinzaine, sans gêner tes courses.' : f === 'vo2' ? 'Des efforts courts qui s’enchaînent, comme les relances en cyclo-cross.' : 'Le cyclo-cross se joue sur les départs et les relances.') : ph.phase === 'base' ? 'Du rythme pour construire le fond, sans te vider.' : 'Séance clé de la semaine.';
    });


    // Day before a race: wake the legs up. Day after: recover.
    const set = (d, type, minutes, reason) => { if (d && d.open && !d.fixed && d.type === 'rest') Object.assign(d, { type, minutes: Math.min(minutes, d.cap), tss: Math.round((Math.min(minutes, d.cap) / 60) * 38), reason, kept: true }); };
    [...wkRaces, ...near].forEach(r => { const n = add(dayOf(r), -1); set(days.find(d => d.date === n), 'openers', 45, `Réveiller les jambes avant ${r.name || r.title}.`); });
    const after = [...allRaces.map(dayOf)].map(d => add(d, 1));
    days.filter(d => after.includes(d.date) && d.open && !d.fixed && d.type === 'rest').forEach(d => { d.kept = true; d.reason = 'Repos après la course.'; });

    // Rest where the athlete rides least, the rest of the load as endurance.
    const pool = days.filter(d => d.open && !d.fixed && d.type === 'rest' && !d.kept);
    const busy = days.filter(d => d.type !== 'rest').length; const room = clamp((kind === 'break' ? (bridge ? 5 : 3) : kind === 'shock' ? 5 : habits.perWeek) - busy, 0, pool.length);
    const ride = [...pool].sort((a, b) => (b.share + Math.min(b.cap, 180) / 180) - (a.share + Math.min(a.cap, 180) / 180) || a.date.localeCompare(b.date)).slice(0, room);
    let todo = Math.max(0, load - sum(days.map(d => d.tss || 0))) / EASY_RATE * 60;
    // One long ride on the day that allows it, away from the eve of a hard day when possible.
    const eve = (d) => HARD.includes(days.find(x => x.date === add(d.date, 1))?.type);
    const long = kind === 'load' && todo >= (roadSoon || ph.phase === 'build' ? 165 : 210) ? [...ride].sort((a, b) => (b.long - (eve(b) ? 45 : 0)) - (a.long - (eve(a) ? 45 : 0)))[0] : null;
    if (long && long.long >= (roadSoon || ph.phase === 'build' ? 90 : 105)) {
      if (roadSoon || ph.phase === 'build') grown += 15;
      const top = long.capped ? long.long : Math.max(Math.min(long.long, 120), Math.min(longest, usualLong + grown));
      const m = Math.min(top, Math.max(105, r15(todo * (roadSoon ? 0.5 : 0.45))));
      Object.assign(long, { type: 'endurance', minutes: m, tss: Math.round((m / 60) * EASY_RATE), reason: roadSoon ? 'La sortie longue, le jour où tu as le plus de temps : elle prépare déjà la route.' : 'La sortie longue de ta semaine, le jour où tu as le plus de temps.' }); todo -= m;
    }
    ride.filter(d => d.type === 'rest').sort((a, b) => b.cap - a.cap).forEach((d, k, l) => {
      const share = d.cap / Math.max(1, sum(l.slice(k).map(x => x.cap))); const min = Math.min(d.cap, r15(todo * share));
      if (min < 45) { if (todo >= 30 && k === 0) Object.assign(d, { type: 'recovery', minutes: 45, tss: 25 }); return; }
      const nextHard = HARD.includes(days.find(x => x.date === add(d.date, 1))?.type); const prevHard = HARD.includes(days.find(x => x.date === add(d.date, -1))?.type);
      const easy = kind === 'break' || (prevHard && nextHard);
      const m = easy ? Math.min(min, 75) : min;
      Object.assign(d, { type: easy ? 'recovery' : 'endurance', minutes: m, tss: Math.round((m / 60) * (easy ? 32 : EASY_RATE)) }); todo -= m;
      d.reason = kind === 'break' ? 'Coupure : roule pour le plaisir, sans objectif.' : easy ? 'Facile entre deux jours durs.' : 'Du volume facile, pour tenir la charge.';
    });

    const total = Math.round(sum(days.map(d => d.tss || 0)));
    const f = [...new Set(days.map(d => d.focus).filter(Boolean))].map(x => FOCUS_TEXT[x]);
    const why = kind === 'shock' ? 'Bloc concentré : 4 séances courtes et intenses en 6 jours, le reste très facile. Retire-le si tu es fatigué.' : recovering ? 'Semaine légère pour encaisser le bloc concentré.' : bridge ? 'Une semaine de relâche plutôt qu’une vraie coupure : la route est trop proche pour s’arrêter.' : kind === 'break' ? 'Tu coupes après la saison pour repartir frais.'
      : kind === 'race' ? 'Semaine allégée avant ton objectif. Si tu peux, dors une heure de plus les trois nuits d’avant.' : kind === 'light' ? 'Semaine légère après 3 semaines chargées.'
        : `Tu fais ${habits.recent} de charge par semaine en ce moment${load > habits.recent * 1.02 ? ', on monte doucement' : ', on reste à ton niveau'}.`;
    out.push({
      start, kind: bridge ? 'light' : kind, label: ph.label, load: Math.round(load), planned: total, focus: f, why,
      races: wkRaces.map(r => ({ name: r.name || r.title, date: dayOf(r), priority: priorityOf(r) })),
      minutes: sum(days.map(d => d.minutes || 0)), days,
      state: {
        phase: kind === 'race' && ph.phase !== 'competition' ? 'peak' : ph.phase, source: 'auto', reason: why, phaseStart: at(start), cycleStart: at(start),
        weekInPhase: phaseWeeks + 1, weekInCycle: (phaseWeeks % 4) + 1, cycleLen: 4, isRecoveryWeek: kind === 'light' || kind === 'break',
        daysToTarget: next ? diff(today, dayOf(next)) : null, label: ph.label, kind,
      },
    });
    phaseWeeks++;
  }
  return { weeks: out, habits, assumptions, weakest, responder: resp, hold: Math.round(hold) };
}
