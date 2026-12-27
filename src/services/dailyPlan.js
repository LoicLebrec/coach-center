/**
 * Today's decision, end to end — pure and deterministic, no React, no storage.
 * Used by the Today view and, bundled, by the server cron that refreshes the
 * home-screen widget every morning (api/_lib/daily-plan.js, `npm run build:server`).
 */

import { inferTrainingType } from './workout-rules';
import {
  PHASES, getSeasonState, templateForDay, weekPlan, pickWorkout, fitToDuration, keepRepRatio,
  lowerOneZone, countWork, blocksMinutes, progressionFor, strengthLevel, strengthForWeek, shrinkToFit,
} from './periodization';
import { strengthSession } from '../data/strengthLibrary';
import { levelShifts, feedbackReadiness } from './rideFeedbackRules';
import { analyzeTraining, decideSession, dataWeaknesses, estimateTss, suggestCycle } from './coachEngine';
import { num } from './number';
import { autoPlan, priorityOf } from './autoPlan';
import { powerNow } from './personal';
import { readSleep } from './sleep';
import { readPower } from './powerReading';
import { chooseRaces, restWeeks, weekendAdvice } from './raceChoice';
import { ZONE_PCT, personalTargets, recentEftp } from './targets';
import { groupSets, sessionText, blockLabel, frTitle } from './workoutText';

export { ZONE_PCT, groupSets, sessionText };
export { profileFromData, weekRanges, weeklyHistory } from './responderProfile';
export { curveRanges } from './powerReading';
export const TYPE_LABELS = {
  recovery: 'Récupération', endurance: 'Endurance', durability: 'Durabilité', tempo: 'Tempo', force: 'Force',
  sweetspot: 'Sous le seuil', threshold: 'Seuil', vo2: 'VO2 max', anaerobic: 'Anaérobie',
  sprint: 'Sprint', race_sim: 'Simulation course', openers: 'Déblocage', rest: 'Repos', race: 'Course', test: 'Test FTP',
};

export function localDayKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function dayOf(e) {
  return String(e?.start_date_local || e?.date || '').slice(0, 10);
}

export { num };

export function mean(values) {
  const v = values.filter(x => x != null);
  return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
}

export function fmtDur(min) {
  if (min < 1) return `${Math.round(min * 60)} s`;
  if (min % 1) return `${Math.floor(min)}′${String(Math.round((min % 1) * 60)).padStart(2, '0')}`;
  return `${min} min`;
}

export function isRace(e) {
  const k = String(e?.kind || e?.category || '').toLowerCase();
  return k === 'race' || k.startsWith('race_');
}

export function isRestDay(e) {
  return String(e?.kind || '').toLowerCase() === 'rest' || e?.trainingType === 'rest';
}

export function sessionMinutes(e) {
  const fromBlocks = blocksMinutes(e?.workoutBlocks || []);
  if (fromBlocks > 0) return Math.round(fromBlocks);
  if (num(e?.durationMin)) return num(e.durationMin);
  if (num(e?.moving_time)) return Math.round(e.moving_time / 60);
  if (num(e?.workout_doc?.duration)) return Math.round(e.workout_doc.duration / 60);
  return null;
}

export function sessionType(e) {
  if (!e) return null;
  if (e.trainingType) return e.trainingType;
  return inferTrainingType(e.name || e.title || '', e.notes || e.description || '');
}

/* ───────────── form & readiness (pure, deterministic) ───────────── */

export function formStatus(tsb) {
  if (tsb == null) return { label: '—', tone: 'muted', hint: 'Pas de données de charge' };
  if (tsb > 15) return { label: 'Très frais', tone: 'blue', hint: 'Bien reposé — idéal pour une course ou un test' };
  if (tsb > 5) return { label: 'Frais', tone: 'green', hint: 'Prêt pour une séance intense' };
  if (tsb > -10) return { label: 'Équilibré', tone: 'green', hint: 'Zone neutre — entraînement normal' };
  if (tsb > -25) return { label: 'Fatigue productive', tone: 'yellow', hint: 'Tu construis — surveille la récup' };
  return { label: 'Surcharge', tone: 'red', hint: 'Fatigue élevée — risque de sur-entraînement' };
}

export const CHECKIN_QUESTIONS = [
  { key: 'sleep', label: 'Sommeil', options: [
    { v: 'bad', label: 'Mauvais', pts: -20 }, { v: 'ok', label: 'Moyen', pts: 0 }, { v: 'good', label: 'Bon', pts: 10 },
  ] },
  { key: 'legs', label: 'Jambes', options: [
    { v: 'heavy', label: 'Lourdes', pts: -20 }, { v: 'normal', label: 'Normales', pts: 0 }, { v: 'fresh', label: 'Fraîches', pts: 10 },
  ] },
  { key: 'energy', label: 'Énergie / moral', options: [
    { v: 'low', label: 'Bas', pts: -15 }, { v: 'ok', label: 'OK', pts: 0 }, { v: 'high', label: 'Au top', pts: 5 },
  ] },
];

export const DEFAULT_CHECKIN = { sleep: 'ok', legs: 'normal', energy: 'ok', sick: false, minutes: null };

export function computeReadiness({ tsb, hrvStatus, hrvRatio, rhrDelta, checkin, extra = [] }) {
  const reasons = [];
  let score = 60;

  if (tsb != null) {
    const pts = tsb > 15 ? 10 : tsb > 5 ? 15 : tsb > -10 ? 5 : tsb > -25 ? -10 : -25;
    score += pts;
    if (pts < 0) reasons.push(`Forme (TSB ${Math.round(tsb)})`);
  }
  // Baseline-band HRV (7 d vs 60 d) when enough history, else today vs 7-day mean.
  if (hrvStatus) {
    if (hrvStatus === 'low') { score -= 15; reasons.push('VFC sous ta normale'); }
    else if (hrvStatus === 'high') score += 5;
  } else if (hrvRatio != null) {
    if (hrvRatio < 0.9) { score -= 15; reasons.push('VFC sous ta moyenne'); }
    else if (hrvRatio > 1.05) score += 5;
  }
  if (rhrDelta != null && rhrDelta >= 5) { score -= 10; reasons.push(`FC repos +${Math.round(rhrDelta)} bpm`); }

  CHECKIN_QUESTIONS.forEach(q => {
    const opt = q.options.find(o => o.v === checkin[q.key]);
    if (!opt) return;
    score += opt.pts;
    if (opt.pts < 0) reasons.push(`${q.label} : ${opt.label.toLowerCase()}`);
  });

  // How yesterday's session felt (services/rideFeedback).
  extra.forEach(x => { score += x.delta; if (x.delta < 0) reasons.push(x.reason); });

  score = Math.max(0, Math.min(100, Math.round(score)));

  let level;
  if (checkin.sick) { level = 'rest'; reasons.unshift('Malade / douleur'); }
  else if (score >= 65) level = 'go';
  else if (score >= 45) level = 'adjust';
  else if (score >= 25) level = 'downgrade';
  else level = 'recover';

  return { score, level, reasons };
}

export const LEVELS = {
  go: { title: 'Feu vert', text: 'Fais la séance comme prévue.', effect: 'séance inchangée', tone: 'green' },
  adjust: { title: 'Séance allégée', text: 'Même objectif, un tiers de répétitions en moins.', effect: '−1/3 des répétitions, volume −15 %', tone: 'yellow' },
  downgrade: { title: 'Intensité réduite', text: 'Intensité retirée, endurance à la place.', effect: 'intensité → endurance, volume −30 %', tone: 'orange' },
  recover: { title: 'Récupération', text: 'Sortie très facile de 45 min max.', effect: 'remplacée par récupération 45 min', tone: 'red' },
  rest: { title: 'Repos', text: 'Pas d’entraînement aujourd’hui. Soigne-toi.', effect: 'repos complet', tone: 'red' },
};

const ADAPT_HARD_TYPES = ['vo2', 'threshold', 'sweetspot', 'tempo', 'force', 'anaerobic', 'sprint', 'race_sim', 'durability', 'test'];

/**
 * Today's bodyweight session, adjusted like the ride: lighter level when the day is
 * "adjust", core only when intensity is removed, nothing on a rest day.
 */
export function adaptStrength(kind, level, readinessLevel) {
  if (!kind || readinessLevel === 'rest') return null;
  if (readinessLevel === 'downgrade' || readinessLevel === 'recover') {
    return { ...strengthSession('core', 1), adjusted: kind !== 'core' || level > 1 ? 'Allégé : gainage seulement' : null };
  }
  if (readinessLevel === 'adjust' && level > 1) return { ...strengthSession(kind, level - 1), adjusted: 'Allégé : niveau en dessous' };
  return strengthSession(kind, level);
}

/** The last few minutes over the time available come off the easy parts, end first. */
function cutEasy(blocks, max) {
  let over = blocksMinutes(blocks) - max;
  const out = [...blocks];
  for (let i = out.length - 1; i >= 0 && over > 0.01; i--) {
    const b = out[i]; const d = Number(b.durationMin) || 0;
    const cut = ['Z1', 'Z2'].includes(b.zone) && !isRest(b) ? Math.min(over, Math.max(0, d - 4)) : 0;
    if (cut) { out[i] = { ...b, durationMin: Math.round((d - cut) * 100) / 100 }; over -= cut; }
  }
  return out;
}

/** Adapt the actual planned blocks to today's readiness + time available. */
export function adaptWorkout(base, level, availableMin, phase) {
  if (!base || level === 'rest') return null;
  let { blocks, trainingType: type, title, objective } = base;
  const baseMin = blocksMinutes(blocks);

  if (type === 'test' && level !== 'go') {
    // A test only means something when fresh: ride easy, test another day.
    const w = pickWorkout('endurance', Math.round(Math.min(baseMin, 75) / 5) * 5, phase);
    ({ blocks, title, objective } = w);
    type = 'endurance';
  } else if (level === 'adjust') {
    blocks = keepRepRatio(blocks, 0.67);
    blocks = fitToDuration(blocks, Math.round(Math.min(blocksMinutes(blocks), baseMin * 0.85)));
  } else if (level === 'downgrade') {
    if (ADAPT_HARD_TYPES.includes(type)) {
      const w = pickWorkout('endurance', Math.round(baseMin * 0.7 / 5) * 5, phase);
      ({ blocks, title, objective } = w);
      type = 'endurance';
    } else {
      blocks = fitToDuration(lowerOneZone(blocks), Math.round(baseMin * 0.7));
    }
  } else if (level === 'recover') {
    const w = pickWorkout('recovery', Math.min(45, baseMin || 45), phase);
    ({ blocks, title, objective } = w);
    type = 'recovery';
  }

  if (availableMin && blocksMinutes(blocks) > availableMin + 3) blocks = shrinkToFit(blocks, availableMin);
  if (availableMin) blocks = cutEasy(blocks, availableMin);

  return { title, objective, trainingType: type, blocks, minutes: Math.round(blocksMinutes(blocks)) };
}

export function diffWorkouts(base, adapted) {
  const out = [];
  if (!base || !adapted) return out;
  if (base.trainingType !== adapted.trainingType) {
    out.push(`${TYPE_LABELS[base.trainingType] || base.trainingType} → ${TYPE_LABELS[adapted.trainingType] || adapted.trainingType}`);
  } else {
    const a = countWork(base.blocks), b = countWork(adapted.blocks);
    if (a !== b) out.push(`${a} → ${b} efforts`);
  }
  const m1 = Math.round(blocksMinutes(base.blocks)), m2 = adapted.minutes;
  if (Math.abs(m1 - m2) >= 3) out.push(`${m1} → ${m2} min`);
  return out;
}

const isRest = (b) => /recover|récup/i.test(b?.label || '');
const sameBlock = (a, b) => a && b && a.zone === b.zone && a.durationMin === b.durationMin;

export function groupBlocks(blocks) {
  const rows = [];
  let i = 0;
  while (i < blocks.length) {
    const w = blocks[i];
    const r = blocks[i + 1];
    let n = 1;
    let j = i;
    if (!isRest(w) && isRest(r)) {
      while (sameBlock(blocks[j + 1], r) && isRest(blocks[j + 1]) && sameBlock(blocks[j + 2], w)) {
        n++;
        j += 2;
      }
      // The rest after the last rep belongs to the set, not to a line of its own.
      if (n > 1 && sameBlock(blocks[j + 1], r) && isRest(blocks[j + 1])) j += 1;
    }
    rows.push(n > 1 ? { ...w, label: String(w.label).replace(/\s*#\d+$/, ''), reps: n, rest: r } : w);
    i = j + 1;
  }
  return rows;
}

function dateOf(key) {
  return new Date(`${key}T12:00:00`);
}

/** Fitness / fatigue / form + today's HRV and resting HR vs the previous 7 days. */
export function computePhysio(wellness, today) {
  const sorted = [...wellness].filter(w => w?.id && w.id <= today).sort((a, b) => a.id.localeCompare(b.id));
  // Start of the day: today's row already includes today's ride.
  const before = sorted.filter(w => w.id < today);
  const last = before[before.length - 1] || sorted[sorted.length - 1] || {};
  // Intervals.icu wellness uses ctl/atl; synthetic (Strava-only) wellness uses icu_ctl/icu_atl.
  const ctl = num(last.icu_ctl ?? last.ctl);
  const atl = num(last.icu_atl ?? last.atl);
  const tsb = ctl != null && atl != null ? ctl - atl : null;

  const todayW = sorted.find(w => w.id === today) || {};
  const prev = sorted.filter(w => w.id < today).slice(-7);
  const hrv = num(todayW.hrv);
  const hrvBase = mean(prev.map(w => num(w.hrv)));
  const rhr = num(todayW.restingHR);
  const rhrBase = mean(prev.map(w => num(w.restingHR)));

  return {
    ctl, atl, tsb,
    hrv, hrvRatio: hrv && hrvBase ? hrv / hrvBase : null,
    rhr, rhrDelta: rhr && rhrBase ? rhr - rhrBase : null,
  };
}

const zoneOf = (pct) => (pct <= 55 ? 'Z1' : pct <= 75 ? 'Z2' : pct <= 90 ? 'Z3' : pct <= 105 ? 'Z4' : pct <= 120 ? 'Z5' : pct <= 150 ? 'Z6' : 'Z7');

/** Workout text written by the Claude connector (api/_lib/claude-session.js) → blocks. */
export function blocksFromText(text) {
  const blocks = [];
  let set = null;
  const close = () => {
    if (set) for (let i = 0; i < set.n; i++) blocks.push(...set.steps.map(s => ({ ...s })));
    set = null;
  };
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trim();
    const rep = /^(\d+)x$/.exec(line);
    if (rep) { close(); set = { n: Number(rep[1]), steps: [] }; continue; }
    const m = /^- (?:([^\d%]+) )?((?:\d+[hms])+) (\d+)(?:-(\d+))?%$/.exec(line);
    if (!m) { if (!line) close(); continue; }
    const secs = [...m[2].matchAll(/(\d+)([hms])/g)].reduce((t, [, n, u]) => t + n * { h: 3600, m: 60, s: 1 }[u], 0);
    const pct = (Number(m[3]) + Number(m[4] || m[3])) / 2;
    const rest = set && set.steps.length > 0 && pct <= 75;
    const step = { label: rest ? 'Récup' : m[1] || 'Bloc', durationMin: secs / 60, zone: zoneOf(pct), pct: [Number(m[3]), Number(m[4] || m[3])] };
    if (set) set.steps.push(step); else blocks.push(step);
  }
  close();
  return blocks;
}

const HARDEST = ['Z7', 'Z6', 'Z5', 'Z4', 'Z3'];
const TYPE_OF_ZONE = { Z7: 'sprint', Z6: 'anaerobic', Z5: 'vo2', Z4: 'threshold', Z3: 'tempo' };
/** Type of a structured session from its steps: the hardest zone with enough time in it. */
function typeFromBlocks(blocks) {
  const time = (z) => blocks.filter(b => b.zone === z).reduce((s, b) => s + b.durationMin, 0);
  const zone = HARDEST.find(z => time(z) >= { Z7: 1.5, Z6: 3, Z5: 6, Z4: 8, Z3: 15 }[z]);
  if (zone) return TYPE_OF_ZONE[zone];
  return time('Z1') >= 0.6 * blocksMinutes(blocks) ? 'recovery' : 'endurance';
}

/** A session written as workout text keeps its own steps instead of a library session. */
export function withClaudeBlocks(e) {
  if (isRace(e) || e?.workoutBlocks?.length) return e;
  const blocks = blocksFromText(e?.description);
  const type = e.trainingType || (e.tags || []).map(t => /^coach:(\w+)$/.exec(t)?.[1]).find(Boolean)
    || (blocks.length ? typeFromBlocks(blocks) : /^repos\b/i.test(e.name || '') ? 'rest' : null);
  if (!blocks.length && !type) return e;
  const notes = String(e.description || '').split(/\n\s*\n/)[0];
  return { ...e, ...(type ? { trainingType: type } : {}), notes: /^(- |\d+x$)/.test(notes) ? '' : notes, ...(blocks.length ? { workoutBlocks: blocks } : {}) };
}

/**
 * Sessions of ours that were shortened or eased for the watch get their original back, so the
 * day is always computed from the plan. rows: [{ eventId, kind, type, base }] from the server.
 */
export function restoreEvents(events = [], rows = []) {
  const byId = new Map(rows.map(r => [String(r.eventId), r]));
  return events.map(e => {
    const r = byId.get(String(e.id));
    if (!r) return e;
    if (r.kind === 'auto') return { ...e, _auto: true };
    return { ...e, _ours: true, ...(r.type ? { trainingType: r.type } : {}), ...(r.base ? { ...r.base, _sent: { name: e.name, description: e.description, moving_time: e.moving_time } } : {}) };
  });
}

/** Local plan first, then Intervals.icu events not already copied locally; notes dropped. */
export function mergeCalendar(plannedEvents, events, { auto = false } = {}) {
  // The session the server wrote for the watch is a result of the plan, never an input to it.
  events = events.filter(e => auto || !e._auto).map(withClaudeBlocks);
  return [
    ...plannedEvents.map(e => ({ ...e, _local: true })),
    ...events.filter(e => !plannedEvents.some(p => dayOf(p) === dayOf(e) && (p.name || p.title) === e.name)),
  ].filter(e => String(e.category || '').toUpperCase() !== 'NOTE');
}

/** Today's planned session and races, local plan first, then the Intervals.icu calendar. */
export function buildCalendar(plannedEvents, events, today) {
  const all = mergeCalendar(plannedEvents, events);
  const todays = all.filter(e => dayOf(e) === today);
  const raceDays = new Set(all.filter(isRace).map(dayOf));
  const t = dateOf(today); t.setDate(t.getDate() + 1);
  const nextRace = all.filter(e => isRace(e) && dayOf(e) >= today).sort((a, b) => dayOf(a).localeCompare(dayOf(b)))[0];
  return {
    planned: todays.find(e => !isRace(e)) || null,
    race: todays.find(isRace) || null,
    raceDays,
    raceTomorrow: raceDays.has(localDayKey(t)),
    nextRace,
    nextRaceDays: nextRace ? Math.round((new Date(`${dayOf(nextRace)}T00:00:00`) - new Date(`${today}T00:00:00`)) / 86400000) : null,
  };
}

export const isAuto = (season) => (season?.mode || 'auto') !== 'manual';

/** The calendar without the races the app advises to leave out (all of it when the athlete steers by hand). */
export function withRaceChoice({ plannedEvents = [], events = [], activities = [], wellness = [], checkin, season, responder = null, availability = {}, today }) {
  if (!isAuto(season)) return { plannedEvents, events, choices: [], skipped: [], weekends: [] };
  const races = mergeCalendar(plannedEvents, events).filter(isRace);
  // The rhythm of the season comes from the training and the goals; the other races fit into it.
  const isGoal = (r) => dayOf(r) < today || priorityOf(r) === 'A';
  const { weeks } = autoPlan({ activities, wellness, events: races.filter(isGoal), skipped: races.filter(r => !isGoal(r)), responder, shock: season?.shock === true, today, weeks: 12 });
  const choices = chooseRaces({ races, activities, wellness, checkin, answers: season?.raceAnswers || {}, rest: restWeeks(weeks), today });
  const weekends = weekendAdvice({ weeks, choices, races, activities, wellness, checkin, availability, today });
  const out = new Set(choices.filter(c => !c.go).map(c => `${c.date}|${c.name}`));
  const kept = (e) => !(isRace(e) && dayOf(e) >= today && out.has(`${dayOf(e)}|${e.name || e.title || 'la course'}`));
  return { plannedEvents: plannedEvents.filter(kept), events: events.filter(kept), choices, weekends, skipped: races.filter(r => !kept(r)) };
}

/** The season the app works out by itself (services/autoPlan), from what computeDay receives. */
export function seasonPlan({ activities, wellness, events = [], plannedEvents = [], availability = {}, recentCurve = null, yearCurve = null, responder = null, season = {}, checkin, choice = null, today, weeks = 4 }) {
  const c = choice || withRaceChoice({ plannedEvents, events, activities, wellness, checkin, season, responder, availability, today });
  const both = { list: [...(recentCurve?.list || []), ...(yearCurve?.list || [])] };
  const plan = autoPlan({ activities, wellness, events: mergeCalendar(c.plannedEvents, c.events), skipped: c.skipped, availability, power: powerNow(both), reading: readPower({ yearCurve, activities }), responder, shock: season?.shock === true, today, weeks });
  return { ...plan, choices: c.choices, weekends: c.weekends };
}

/** Strength work goes around the rides of an automatic week. */
function autoWeek(wk, seasonState, overrides = {}, today) {
  const flags = wk.days.map((d, i) => ({ today: d.type === 'race', tomorrow: wk.days[i + 1]?.type === 'race' }));
  const auto = strengthForWeek(seasonState, wk.days, flags);
  return wk.days.map((d, i) => {
    const o = overrides[d.date];
    const strength = d.date < today || o?.strength === false ? null : typeof o?.strength === 'string' ? o.strength : o?.strength === true ? auto[i] || 'core' : auto[i];
    return { ...d, ...(o?.type ? { type: o.type, minutes: o.type === 'rest' ? 0 : Number(o.minutes) || 60, overridden: true, family: null, level: null, reason: null } : {}), strength };
  });
}

/** Base session: planned blocks > planned name matched to library > season template — then the data checks. */
export function buildBaseSession({ cal, seasonState, progression, weaknesses, analysis, date, override = null, responder = null, maxMinutes = null, targetMinutes = null, autoDay = null }) {
  // A day edited by hand in the plan beats whatever the calendar had.
  const planned = override ? null : cal.planned;
  if (planned) {
    if (isRestDay(planned)) return { rest: true, source: 'planned' };
    const type = sessionType(planned);
    const plannedMin = sessionMinutes(planned) || 60;
    const d = decideSession({ type, minutes: plannedMin }, analysis);
    if (planned.workoutBlocks?.length && d.type === type) {
      let blocks = planned.workoutBlocks.map(b => ({ ...b, durationMin: Number(b.durationMin) || 0 }));
      if (maxMinutes && blocksMinutes(blocks) > maxMinutes + 3) blocks = shrinkToFit(blocks, maxMinutes);
      return {
        source: 'planned', title: planned.name || planned.title, objective: planned.notes || '',
        trainingType: type, blocks, dataChanges: d.changes,
      };
    }
    const w = pickWorkout(d.type, maxMinutes ? Math.min(d.minutes, maxMinutes) : d.minutes, seasonState.phase, progression);
    return { ...w, source: 'planned-matched', plannedName: planned.name || planned.title, trainingType: d.type, dataChanges: d.changes };
  }
  const tpl = autoDay && !override ? { type: autoDay.type, minutes: autoDay.minutes } : templateForDay(seasonState, date, { weaknesses, hasRaceTomorrow: cal.raceTomorrow, override, responder });
  if (tpl.type === 'rest') return { rest: true, source: tpl.overridden ? 'override' : 'season' };
  if (targetMinutes && tpl.type !== 'recovery') tpl.minutes = targetMinutes;
  else if (maxMinutes) tpl.minutes = Math.min(tpl.minutes, maxMinutes);
  const d = decideSession(tpl, analysis);
  const own = autoDay && !override && d.type === autoDay.type ? { family: autoDay.family, ...(autoDay.level ? { level: autoDay.level } : {}) } : {};
  const w = pickWorkout(d.type, d.minutes, seasonState.phase, { ...progression, ...own });
  return { ...w, source: tpl.overridden ? 'override' : 'season', trainingType: d.type, plannedType: tpl.type, dataChanges: d.changes, ...(own.family !== undefined || d.type === autoDay?.type ? { reason: autoDay?.reason } : {}) };
}

/**
 * Everything the Today view shows.
 * season: season config; profileWeaknesses: self-declared; checkin: today's answers (or DEFAULT_CHECKIN).
 * responder: traits from services/responderProfile ({ volume, intensity, rest }) or null.
 */
export function computeDay({
  wellness = [], activities = [], athlete = null, events = [], plannedEvents = [], powerCurve = null,
  season, profileWeaknesses = [], checkin = DEFAULT_CHECKIN, today = localDayKey(), responder = null,
  availability = {}, feedback = {}, recentCurve = null, yearCurve = null,
}) {
  const date = dateOf(today);
  // A cycle scheduled from the suggestion takes over on its start date.
  const pending = season?.pendingCycle;
  if (pending?.cycleStart && pending.cycleStart <= today) season = { ...season, ...pending, pendingCycle: null };
  const choice = withRaceChoice({ plannedEvents, events, activities, wellness, checkin, season, responder, availability, today });
  ({ plannedEvents, events } = choice);
  const physio = computePhysio(wellness, today);
  const cal = buildCalendar(plannedEvents, events, today);
  const plan = isAuto(season) ? seasonPlan({ activities, wellness, events, plannedEvents, availability, recentCurve, yearCurve, responder, season, choice, today, weeks: 1 }) : null;
  const seasonState = plan ? plan.weeks[0].state : getSeasonState(season, date);
  const analysis = analyzeTraining({ shock: plan?.weeks[0].kind === 'shock', wellness, activities, athlete, powerCurve, seasonState, weekLoad: plan ? plan.weeks[0].load : null, today });
  // Manual cycle focus > limiter measured on the power curve > self-declared profile.
  const weaknesses = season?.cycleFocus && season.cycleFocus !== 'auto'
    ? [season.cycleFocus]
    : dataWeaknesses(analysis, profileWeaknesses);
  const progression = { ...progressionFor(seasonState, responder), levelShift: levelShifts(feedback) };
  const overrides = season?.dayOverrides || {};
  const yesterday = (() => { const y = dateOf(today); y.setDate(y.getDate() - 1); return localDayKey(y); })();
  const week = plan ? autoWeek(plan.weeks[0], seasonState, overrides, today) : weekPlan(seasonState, date, { weaknesses, raceDays: cal.raceDays, overrides, responder, availability, today });
  const todayPlan = week.find(d => d.date === today) || {};
  const avail = availability?.[today] || null;
  // The watch's night counts by itself. The athlete's own answer wins: « bon » cancels it, « mauvais » is not counted twice.
  const sleep = readSleep(wellness, today);
  const sleepPts = checkin.sleep === 'good' ? 0 : checkin.sleep === 'bad' ? Math.min(0, sleep.delta + 20) : sleep.delta;
  const readiness = computeReadiness({
    tsb: physio.tsb, hrvStatus: analysis.hrv?.status, hrvRatio: physio.hrvRatio,
    rhrDelta: analysis.rhr.delta ?? physio.rhrDelta, checkin,
    extra: [...feedbackReadiness(feedback[yesterday]), ...(sleepPts ? [{ delta: sleepPts, reason: sleep.reason }] : [])],
  });
  // A day off or a session moved here by the availability beats the calendar and the template.
  const availOverride = todayPlan.unavailable || todayPlan.movedFrom ? { type: todayPlan.type, minutes: todayPlan.minutes } : null;
  const base = {
    ...buildBaseSession({
      cal, seasonState, progression, weaknesses, analysis, date, override: overrides[today] || availOverride, responder,
      // Time available: sets the session length (calendar sessions are only shortened).
      maxMinutes: num(avail?.minutes),
      targetMinutes: !plan && (todayPlan.capped || todayPlan.carried) ? todayPlan.minutes : null,
      autoDay: plan && !todayPlan.unavailable && !todayPlan.race && !todayPlan.fixed ? todayPlan : null,
    }),
    ...(todayPlan.unavailable ? { unavailable: true } : {}),
    ...(todayPlan.movedFrom ? { movedFrom: todayPlan.movedFrom } : {}),
    ...(todayPlan.movedTo ? { movedTo: todayPlan.movedTo } : {}),
    ...(todayPlan.dropped ? { dropped: todayPlan.dropped } : {}),
    ...(todayPlan.carried ? { carried: todayPlan.carried } : {}),
  };
  // checkin.minutes is the pre-availability way of saying "short on time today".
  const timeCap = [avail ? null : checkin.minutes, num(avail?.minutes)].filter(Boolean);
  const ftp = num(athlete?.icu_ftp) || num(athlete?.ftp) || null;
  const targets = personalTargets({ ftp, eftp: recentEftp(activities, today), recentCurve, reading: readPower({ yearCurve, activities }) });
  const adapted = cal.race || base.rest ? null : adaptWorkout(base, readiness.level, timeCap.length ? Math.min(...timeCap) : null, seasonState.phase);
  const strengthKind = week.find(d => d.date === today)?.strength || null;
  const strength = cal.race ? null : adaptStrength(strengthKind, strengthLevel(seasonState), readiness.level);
  const cycle = plan ? null : suggestCycle({ analysis, seasonState, season, today, weaknesses: profileWeaknesses });
  const own = (w) => (w?.blocks ? { ...w, title: frTitle(w.title), blocks: w.blocks.map(b => ({ ...b, label: blockLabel(b), pct: b.pct || targets.zones[b.zone] })) } : w);
  return {
    today, season, physio, cal, seasonState, analysis, weaknesses, progression, week, readiness, base: own(base), adapted: own(adapted), strength, cycle, targets, sleep: { ...sleep, used: sleepPts < 0 }, choices: choice.choices, weekends: choice.weekends, plan: plan ? { ...plan.weeks[0], assumptions: plan.assumptions } : null,
    // Compared with the session as planned, before the time available shortened it.
    changes: diffWorkouts(base.source === 'planned' && cal.planned?.workoutBlocks?.length ? { ...base, blocks: cal.planned.workoutBlocks } : base, adapted),
    form: formStatus(physio.tsb),
    level: LEVELS[readiness.level],
    phaseInfo: { ...PHASES[seasonState.phase], ...(seasonState.label ? { label: seasonState.label, desc: plan.weeks[0].why } : {}) },
  };
}

/**
 * The next `weeks` weeks (from this Monday), day by day, with the session each day
 * would get. Precedence per day: race > hand-made override > calendar session > season template.
 * No readiness adaptation here — that only exists for today.
 */
export function buildOutlook({ season, plannedEvents = [], events = [], weaknesses = [], today = localDayKey(), weeks = 4, responder = null, availability = {}, feedback = {}, activities = [], wellness = [], athlete = null, recentCurve = null, yearCurve = null, checkin }) {
  const choice = withRaceChoice({ plannedEvents, events, activities, wellness, checkin, season, responder, availability, today });
  ({ plannedEvents, events } = choice);
  const shift = levelShifts(feedback);
  const all = mergeCalendar(plannedEvents, events);
  const byDay = new Map();
  for (const e of all) byDay.set(dayOf(e), [...(byDay.get(dayOf(e)) || []), e]);
  const raceDays = new Set(all.filter(isRace).map(dayOf));
  const overrides = season?.dayOverrides || {};
  const plan = isAuto(season) ? seasonPlan({ activities, wellness, events, plannedEvents, availability, recentCurve, yearCurve, responder, season, choice, today, weeks }) : null;
  const ftp = num(athlete?.icu_ftp) || num(athlete?.ftp) || null;
  const targets = personalTargets({ ftp, eftp: recentEftp(activities, today), recentCurve, reading: readPower({ yearCurve, activities }) });
  const mine = (bs) => bs.map(b => ({ ...b, label: blockLabel(b), pct: b.pct || targets.zones[b.zone] }));

  return Array.from({ length: weeks }, (_, w) => {
    const ref = dateOf(today);
    ref.setDate(ref.getDate() + 7 * w);
    if (w > 0) ref.setDate(ref.getDate() - ((ref.getDay() + 6) % 7)); // Monday of later weeks
    const refKey = localDayKey(ref);
    // A scheduled cycle counts for the weeks after its start.
    const p = season?.pendingCycle;
    const cfg = p?.cycleStart && p.cycleStart <= refKey ? { ...season, ...p, pendingCycle: null } : season;
    const wk = plan?.weeks[w];
    const state = wk ? wk.state : getSeasonState(cfg, ref);
    const progression = { ...progressionFor(state, responder), levelShift: shift };
    const sLevel = strengthLevel(state);
    const days = (wk ? autoWeek(wk, state, overrides, today) : weekPlan(state, ref, { weaknesses, raceDays, overrides, responder, availability, today })).map(d => {
      if (d.past) return { ...d, blocks: [], strength: null };
      const evs = byDay.get(d.date) || [];
      const race = evs.find(isRace);
      if (race) return { ...d, type: 'race', minutes: 0, source: 'race', title: race.name || race.title || 'Course', blocks: [], strength: null };
      d = { ...d, strength: d.strength ? strengthSession(d.strength, sLevel) : null };
      if (d.unavailable) return { date: d.date, type: 'rest', minutes: 0, source: 'availability', unavailable: true, movedTo: d.movedTo, dropped: d.dropped, blocks: [], strength: null };
      const planned = !d.overridden && !d.movedFrom && evs.find(e => !isRace(e));
      if (planned && isRestDay(planned)) return { date: d.date, type: 'rest', minutes: 0, source: 'planned', blocks: [], strength: d.strength };
      if (planned) {
        const type = sessionType(planned) || 'endurance';
        const minutes = sessionMinutes(planned) || 60;
        const cap = num(availability?.[d.date]?.minutes);
        let blocks = planned.workoutBlocks?.length
          ? planned.workoutBlocks.map(b => ({ ...b, durationMin: Number(b.durationMin) || 0 }))
          : pickWorkout(type, cap ? Math.min(minutes, cap) : minutes, state.phase, progression).blocks;
        if (cap && blocksMinutes(blocks) > cap + 3) blocks = shrinkToFit(blocks, cap);
        return {
          date: d.date, type, minutes, source: 'planned', blocks: mine(blocks), strength: d.strength,
          title: planned.name || planned.title, objective: planned.notes || '', tss: estimateTss(mine(blocks)),
        };
      }
      const source = d.overridden ? 'override' : d.movedFrom ? 'moved' : 'plan';
      if (d.type === 'rest') return { ...d, source, blocks: [] };
      const wo = pickWorkout(d.type, d.minutes, state.phase, { ...progression, ...(d.family ? { family: d.family } : {}), ...(d.level ? { level: d.level } : {}) });
      const own = mine(wo.blocks);
      return {
        ...d, source, blocks: own, title: frTitle(wo.title), objective: wo.objective, tss: estimateTss(own),
        family: wo.family, familyLabel: wo.familyLabel, level: wo.level, levelCount: wo.levelCount,
      };
    });
    return { start: days[0].date, state, phaseInfo: { ...PHASES[state.phase], ...(state.label ? { label: state.label } : {}) }, days, ...(wk ? { why: wk.why, focus: wk.focus, load: wk.load, races: wk.races } : {}) };
  });
}

/** One sentence when the plan for today was replaced by another session. */
export function whyChanged({ base }) {
  if (base.source !== 'planned-matched' || !base.dataChanges?.length) return null;
  return `À la place de « ${base.plannedName} » : ${base.dataChanges.map(c => c.text).join(', ')}.`;
}

/** The next days (tomorrow on) as workouts for the calendar the watch reads: { 'YYYY-MM-DD': workout | null }. */
export function watchAhead(outlook, today, days = 6) {
  const last = new Date(`${today}T12:00:00`); last.setDate(last.getDate() + days);
  const out = {};
  outlook.flatMap(w => w.days).filter(d => d.date > today && d.date <= localDayKey(last) && !['planned', 'race'].includes(d.source)).forEach(d => {
    out[d.date] = d.type === 'rest' || !d.blocks?.length ? null : {
      name: d.title, description: sessionText(d.blocks, [d.objective, d.reason].filter(Boolean).join('\n')), type: 'Ride', category: 'WORKOUT',
      moving_time: Math.round(blocksMinutes(d.blocks) * 60), tags: [`coach:${d.type}`], trainingType: d.type,
    };
  });
  return out;
}

/** Today's session as an Intervals.icu workout, or null on a rest or race day. */
export function watchWorkout(day) {
  const { cal, base, adapted, readiness, targets } = day;
  if (cal.race || base.rest || readiness.level === 'rest' || !adapted?.blocks?.length) return null;
  const why = whyChanged(day);
  const notes = [base.notes || adapted.objective, base.reason, day.sleep?.used && day.changes.length ? `${day.sleep.reason}.` : null, why, base.source === 'planned' ? null : targets?.why, !why && day.changes.length ? `Adapté aujourd’hui : ${day.changes.join(', ')}.` : null].filter(Boolean).join('\n');
  return {
    name: adapted.title, description: sessionText(adapted.blocks, notes), type: 'Ride', category: 'WORKOUT',
    moving_time: Math.round(blocksMinutes(adapted.blocks) * 60), tags: [`coach:${adapted.trainingType}`], trainingType: adapted.trainingType,
  };
}

/** Compact JSON for the widgets (iOS Scriptable, GNOME extension). */
/** « 9×(30 s / 15 s), 30 s, 3 min, 9×… » reads as « 3 séries de 10×30 s ». */
function compactSets(groups) {
  const same = (a, b) => a && b && a.durationMin === b.durationMin && a.zone === b.zone;
  const g = [];
  for (let i = 0; i < groups.length; i++) {
    const a = groups[i]; const last = groups[i + 1];
    if (a.n > 1 && last?.n === 1 && last.steps.length === 1 && same(last.steps[0], a.steps[0])) { g.push({ ...a, n: a.n + 1 }); i++; } else g.push(a);
  }
  const key = (x) => JSON.stringify([x.n, x.steps.map(s => [s.durationMin, s.zone, s.pct])]);
  const out = [];
  for (let i = 0; i < g.length; i++) {
    let sets = 1; let j = i;
    while (g[i].n > 1 && g[j + 1]?.n === 1 && isRest(g[j + 1].steps[0]) && g[j + 2] && key(g[j + 2]) === key(g[i])) { sets++; j += 2; }
    out.push({ ...g[i], sets }); i = j;
  }
  return out;
}

export function buildSnapshot(day, { ftp = null, source = 'app', outlook = [], activities = [] } = {}) {
  const { cal, base, adapted, strength, readiness, analysis, week, physio, seasonState, form, level, phaseInfo, changes, cycle } = day;
  const wattsFor = (b) => {
    const pct = b.pct || ZONE_PCT[b.zone];
    if (!ftp || !pct) return '';
    if (b.zone === 'Z7') return ' à fond';
    const [lo, hi] = pct.map(p => Math.round(ftp * p / 100));
    return lo === hi ? ` ${lo} W` : ` ${lo}-${hi} W`;
  };
  const linesOf = (blocks) => compactSets(groupSets(blocks).filter(g => g.n > 1 || !/échauff|retour/i.test(g.steps[0].label || ''))).slice(0, 5).map(({ n, steps, sets = 1 }) => (n > 1
    ? `${sets > 1 ? `${sets} séries de ` : ''}${n}×${steps.filter(b => !isRest(b)).map(b => `${fmtDur(b.durationMin)}${wattsFor(b)}`).join(' + ')}${steps.some(isRest) ? ` / ${fmtDur(steps.find(isRest).durationMin)} facile` : ''}`
    : `${fmtDur(steps[0].durationMin)}${wattsFor(steps[0])} ${steps[0].label}`));
  // Already ridden: the widget says so and shows what comes next.
  const rides = activities.filter(a => dayOf(a) === day.today && /ride/i.test(a.type || '') && (num(a.moving_time) || 0) >= 1200);
  const done = rides.length ? { minutes: Math.round(rides.reduce((t, a) => t + num(a.moving_time), 0) / 60), load: Math.round(rides.reduce((t, a) => t + (num(a.icu_training_load) || 0), 0)) } : null;
  const end = new Date(`${day.today}T12:00:00`); end.setDate(end.getDate() + 7);
  const days = outlook.flatMap(w => w.days).filter(d => d.date > day.today && d.date <= localDayKey(end)).map(d => ({
    date: d.date, kind: d.type === 'race' ? 'race' : d.type === 'rest' ? 'rest' : 'workout', title: d.type === 'rest' ? 'Repos' : d.title || TYPE_LABELS[d.type],
    type: TYPE_LABELS[d.type] || d.type, minutes: d.minutes || 0, ...(d.blocks?.length && !['rest', 'race'].includes(d.type) ? { lines: linesOf(d.blocks).slice(0, 3), zones: d.blocks.map(b => [b.zone, Number(b.durationMin) || 0]) } : {}),
  }));
  const we = (day.weekends || []).find(w => w.date >= day.today);
  let session = null;
  if (cal.race) session = { kind: 'race', title: cal.race.name || cal.race.title || 'Course' };
  else if (base.rest) session = { kind: 'rest', title: 'Repos' };
  else if (readiness.level === 'rest') session = { kind: 'rest', title: 'Repos conseillé' };
  else if (adapted) {
    session = {
      kind: 'workout',
      title: adapted.title,
      type: TYPE_LABELS[adapted.trainingType] || adapted.trainingType,
      minutes: adapted.minutes,
      tss: estimateTss(adapted.blocks),
      lines: linesOf(adapted.blocks),
      zones: adapted.blocks.map(b => [b.zone, Number(b.durationMin) || 0]),
      changes: [...(base.dataChanges || []).map(c => c.text), ...changes],
    };
  }
  return {
    v: 1,
    source,
    date: day.today,
    generatedAt: new Date().toISOString(),
    why: base.reason || null,
    phase: `${phaseInfo.label}${seasonState.isRecoveryWeek ? ' · récup' : ` · S${seasonState.weekInCycle}/${seasonState.cycleLen}`}`,
    form: { tsb: physio.tsb != null ? Math.round(physio.tsb) : null, ctl: physio.ctl != null ? Math.round(physio.ctl) : null, label: form.label, tone: form.tone },
    readiness: { score: readiness.score, title: level.title, tone: level.tone },
    load: { done: analysis.week.doneTss, target: analysis.week.weekTarget },
    session, done, days,
    weekend: we ? { date: we.date, go: we.go, best: !!we.best, race: we.race || null } : null,
    strength: strength ? { title: strength.title, minutes: strength.minutes } : null,
    week: week.map(d => ({ date: d.date, type: d.type === 'rest' ? 'Repos' : TYPE_LABELS[d.type], minutes: d.minutes, strength: !!d.strength })),
    nextRace: cal.nextRace ? { name: cal.nextRace.name || cal.nextRace.title || 'Course', days: cal.nextRaceDays } : null,
    signals: analysis.signals.slice(0, 3).map(sig => ({ title: sig.title, tone: sig.tone })),
    cycle: cycle ? { title: cycle.title, start: cycle.start, summary: cycle.summary } : null,
  };
}
