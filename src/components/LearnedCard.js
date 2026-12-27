import React, { useMemo } from 'react';
import { TRIAL, readSignals } from '../services/learn';
import { readSleep, hoursText } from '../services/sleep';
import { TRAIT_TEXT } from '../services/responderProfile';
import { localDayKey } from '../services/dailyPlan';

const pc = (x) => `${Math.round(x * 100)} %`;
const n1 = (x) => `${x > 0 ? '+' : ''}${(Math.round(x * 10) / 10).toString().replace('.', ',')} %`;

const METHODS = [
  ['30 s fort / 15 s facile', 'En 10 semaines, 9 cyclistes entraînés ont plus gagné qu’avec des efforts de 5 min. Petit groupe, un seul laboratoire, et l’écart fond quand chacun gère son effort.', 'Rønnestad 2015, Appelhans 2025', 'https://www.justzone2.com/research/30-15-intervals'],
  ['Bloc concentré', '5 séances intenses en 6 jours puis du repos ont mieux marché que l’entraînement habituel. L’app en met 4, une seule fois, loin des courses.', 'Solli 2025', 'https://onlinelibrary.wiley.com/doi/10.1002/ejsc.12223'],
  ['Sprints de 30 s dans du facile', 'Une fois par semaine pendant la coupure, ils ont gardé la puissance de cyclistes élite (16 coureurs).', 'Almquist 2020', 'https://www.ncbi.nlm.nih.gov/pmc/articles/PMC7518025/'],
  ['Sommeil', 'Dormir 6 h ou moins fait baisser la performance en moyenne, avec des écarts très variables. Trois nuits plus longues ont aidé 9 cyclistes à mieux tenir un contre-la-montre.', 'Craven 2022', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC9584849/'],
  ['Efforts en fin de sortie longue', 'Tenir sa puissance fatigué est une qualité à part. Que ces séances la développent est logique, mais encore peu prouvé.', 'Maunder 2021', null],
];

function trialText(t) {
  if (!t || !(t.n[0] + t.n[1])) return ['Quelle méthode marche sur toi', `L’app alterne deux façons de travailler le haut de ton moteur, dans un ordre tiré au sort : ${TRIAL.a.label}, et ${TRIAL.b.label}. Elle mesure à chaque fois le temps passé près de ta fréquence maximale. Aucune séance comptée pour l’instant, il en faut au moins ${TRIAL.minPairs} de chaque.`];
  const count = `${t.n[0]} séance${t.n[0] > 1 ? 's' : ''} contre ${t.n[1]}`;
  if (!t.means) return ['Quelle méthode marche sur toi', `${TRIAL.a.label} ou ${TRIAL.b.label} : ${count}. Il en faut au moins ${TRIAL.minPairs} de chaque.`];
  const nums = `Temps près de ta fréquence maximale : ${pc(t.means[0])} de l’effort en ${TRIAL.a.label}, ${pc(t.means[1])} en ${TRIAL.b.label} (${count}).`;
  return t.winner ? [`${TRIAL[t.winner].label} marche mieux sur toi`, `${nums} Le plan la choisit 4 fois sur 5, et reteste l’autre.`] : ['Quelle méthode marche sur toi', `${nums} Pas encore assez net pour choisir.`];
}

/** What the app knows about how this athlete responds, how sure it is, and what it changes. */
export default function LearnedCard({ activities, wellness, responder, trial }) {
  const today = localDayKey();
  const s = useMemo(() => readSignals({ activities, wellness, today }), [activities, wellness, today]);
  const p = responder.profile; const items = [trialText(trial)];
  if (responder.status === 'ok' && p?.ready) {
    const on = Object.entries(p.traits).filter(([, v]) => v);
    if (on.length) on.forEach(([k, v]) => items.push([TRAIT_TEXT[k][v].label, `Vu sur ${p.blocks} blocs de 4 semaines, comparé à environ 1 400 cyclistes. Dans ton plan : ${TRAIT_TEXT[k][v].plan}.`]));
    else items.push(['Volume, intensité, repos', `Sur ${p.blocks} blocs de 4 semaines, ta puissance réagit comme celle de la moyenne d’environ 1 400 cyclistes. Le plan ne force donc rien de ce côté.`]);
  } else items.push(['Volume, intensité, repos', responder.status === 'loading' ? 'Lecture de tes deux dernières années…' : p ? `Pas encore assez de blocs avec la puissance : ${p.totalBlocks || 0} sur ${p.minBlocks}. Plus tu roules avec le capteur, plus vite l’app saura.` : 'Tes deux dernières années n’ont pas pu être lues. L’app réessaiera à la prochaine ouverture.']);
  const z = readSleep(wellness, today);
  items.push(['Ton sommeil', z.mean
    ? `${hoursText(z.mean)} en moyenne sur ${z.nights} nuits, dont ${z.shortNights || 'aucune'} de 6 h ou moins. Après une nuit courte, l’app allège la séance du jour. Après deux nuits courtes, elle retire l’intensité et la replace plus tard.`
    : 'Pas assez de nuits enregistrées. Porte ta montre la nuit, et l’app en tiendra compte.']);
  if (s.ready) {
    const t = s.trend; const clear = t.lo > 0 || t.hi < 0;
    items.push(['Tes watts pour un même pouls', clear
      ? `${n1(t.v)} en 100 jours, à intensité égale (entre ${n1(t.lo)} et ${n1(t.hi)}, ${s.n} sorties). ${s.temperature ? 'La température est prise en compte.' : 'La météo plus fraîche peut en expliquer une partie.'}`
      : `Pas de changement net en 100 jours, sur ${s.n} sorties.`]);
    const f = s.form;
    items.push(['Ton chiffre de forme', f.lo > 0 || f.hi < 0 ? `Quand il est plus haut de 10 points la veille, tes watts pour un même pouls changent de ${n1(f.v)}.` : 'Chez toi, il n’annonce pas tes watts pour un même pouls le lendemain. Fie-toi aussi à tes sensations.']);
  }
  return (
    <section className="card learned">
      <h2>Ce que l’app apprend de toi</h2>
      <ul>{items.map(([a, b]) => <li key={a}><b>{a}</b><span>{b}</span></li>)}</ul>
      <details className="today-fold">
        <summary><span className="today-fold-title">Les méthodes de ton plan, et leurs preuves</span></summary>
        <ul>{METHODS.map(([a, b, ref, url]) => <li key={a}><b>{a}</b><span>{b} {url ? <a href={url} target="_blank" rel="noopener noreferrer">{ref}</a> : ref}</span></li>)}</ul>
      </details>
    </section>
  );
}
