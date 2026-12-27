/** Session blocks ↔ the workout text Intervals.icu turns into steps on the watch. */
import { ZONE_PCT } from './targets';

const LABELS = [
  [/^(30\/15|40\/20)\b.*/, 'Fort'], [/^(15\/15\b.*|anaerobic)$/i, 'Très fort'], [/^RSA\b.*/, 'Sprint'], [/^Tempo S\d$/, 'Tempo'], [/^Easy Spin$/i, 'Facile'],
  [/^Mobility$/i, 'Mobilité'], [/^Build$/, 'Monte progressivement'], [/^Late (?=SS|VO2)/, ''], [/^Late threshold$/, 'Seuil'], [/^SS$/, 'Sous le seuil'],
  [/^Final sprint$/i, 'Sprint final'], [/^Force \d+ ?rpm$/i, 'Force, gros braquet'], [/^Sub-threshold$/i, 'Juste sous le seuil'], [/^Standing start$/i, 'Départ arrêté'],
  [/^Surge$/i, 'Attaque'], [/^Break attack$/i, 'Attaque'], [/^Break hold$/i, 'Tenir au seuil'], [/^High cadence$/i, 'Haute cadence'],
  [/^warm.?up.*/i, 'Échauffement'], [/^cool.?down.*/i, 'Retour au calme'], [/^set recovery/i, 'Récup entre séries'], [/^recover(y)?$/i, 'Récup'],
  [/^(threshold)$/i, 'Seuil'], [/^openers?$/i, 'Accélération'], [/fast start/i, 'départ rapide'], [/^o\/u .* under$/i, 'Juste sous le seuil'], [/^o\/u .* over$/i, 'Juste au-dessus du seuil'],
  [/attack/i, 'attaque'], [/\bhold\b/i, 'tenir'], [/tempo finish/i, 'Fin au tempo'], [/burst/i, 'relance'], [/sweet ?spot/i, 'Sous le seuil'], [/cadence skills?/i, 'Vélocité'],
];
export const frLabel = (label) => LABELS.reduce((s, [re, to]) => s.replace(re, to), String(label || 'Bloc').replace(/\s*#\d+/, '').trim()) || 'Bloc';

/** A burst between two tempo blocks is stored as the “rest” of the set: name it for what it is. */
export const blockLabel = (b) => (/^Z[4-7]$/.test(b.zone) && /recover|récup/i.test(b.label || '') ? 'Relance' : frLabel(b.label));

const TITLES = [
  [/^Long Z2/, 'Endurance longue'], [/^Endurance \+ Cadence Drills/, 'Endurance et vélocité'], [/^Endurance \+ Sprint Touches/, 'Endurance et sprints courts'],
  [/^Endurance \+ Tempo Finish/, 'Endurance, fin au tempo'], [/^Recovery Spin \+ Mobility/, 'Récupération et mobilité'], [/^Recovery Spin/, 'Récupération'],
  [/^Race Openers/, 'Déblocage avant course'], [/^Short Openers/, 'Déblocage court'], [/^Race Sim/, 'Simulation de course'], [/^Durability/, 'Endurance avec intensité'],
  [/^Fast-Start VO2/, 'VO2 départ rapide'], [/^Rønnestad 30\/15/, '30/15'], [/^Microbursts/, 'Micro-relances'], [/^Norwegian/, 'Blocs juste sous le seuil'],
  [/^Over-Unders/, 'Autour du seuil'], [/^RSA/, 'Sprints répétés'], [/^Sprint Pmax/, 'Sprints à fond'], [/^Standing Starts/, 'Départs arrêtés'],
  [/^Sweet Spot/, 'Sous le seuil'], [/^Tempo Bursts/, 'Tempo et relances'], [/^Threshold/, 'Seuil'], [/^Anaerobic/, 'Efforts courts'], [/^Breakaway/, 'Échappée'],
  [/^Z2 Endurance Ride/, 'Endurance'],
  // Length and repeats change with the day: they are shown next to the title, never in it.
  [/^(30\/15|VO2 40\/20|(?!Test)[^\d(]*?[^\d\s(])\s+\d+(?:h|×|s|′).*$/, '$1'],
];
export const frTitle = (t) => TITLES.reduce((s, [re, to]) => s.replace(re, to), String(t || ''));

const key = (b) => `${blockLabel(b)}|${Math.round((Number(b.durationMin) || 0) * 60)}|${b.zone}|${(b.pct || []).join('-')}`;

/** Consecutive repeats of 1 to 4 steps → [{ n, steps }]. */
export function groupSets(blocks = []) {
  const out = []; const keys = blocks.map(key);
  let i = 0;
  while (i < blocks.length) {
    let best = { n: 1, len: 1 };
    for (let len = 2; len <= 4; len++) {
      let n = 1;
      while (i + (n + 1) * len <= blocks.length && keys.slice(i, i + len).every((k, j) => k === keys[i + n * len + j])) n++;
      if (n > 1 && n * len > best.n * best.len) best = { n, len };
    }
    out.push({ n: best.n, steps: blocks.slice(i, i + best.len) });
    i += best.n * best.len;
  }
  return out;
}

const dur = (min) => {
  const s = Math.max(5, Math.round(min * 60)); const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}h` : ''}${m ? `${m}m` : ''}${s % 60 ? `${s % 60}s` : ''}`;
};
const step = (b) => {
  const [lo, hi] = b.pct || ZONE_PCT[b.zone] || ZONE_PCT.Z2;
  // Digits in a label would be read as a duration or a target.
  const label = blockLabel(b).replace(/[\d%′″]/g, '').replace(/\s+/g, ' ').trim();
  return `- ${label ? `${label} ` : ''}${dur(Number(b.durationMin) || 0)} ${b.zone === 'Z7' ? Math.min(lo, 170) : lo === hi ? lo : `${lo}-${hi}`}%`;
};

export function sessionText(blocks, notes = '') {
  const body = groupSets(blocks.filter(b => Number(b.durationMin) > 0)).map(({ n, steps }) => (n > 1 ? `\n${n}x\n${steps.map(step).join('\n')}\n` : steps.map(step).join('\n'))).join('\n')
    .replace(/\n{3,}/g, '\n\n').trim();
  const intro = String(notes || '').split('\n').map(l => l.replace(/^[\s\-*•]+/, '').replace(/^(\d+)\s*x\b/i, '$1 ×').trim()).filter(Boolean).join('\n');
  return [intro, body].filter(Boolean).join('\n\n');
}
