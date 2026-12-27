import React, { useState } from 'react';
import Picto from './Pictos';
import RaceForm from './RaceForm';

const d = (k) => new Date(`${k}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
const h = (min) => `${Math.round(min / 30) / 2} h`.replace('.', ',');

const span = (k) => { const a = new Date(`${k}T12:00:00`); const b = new Date(a); b.setDate(a.getDate() + 1); return a.getMonth() === b.getMonth() ? `${a.getDate()} et ${d(`${k.slice(0, 8)}${String(b.getDate()).padStart(2, '0')}`)}` : `${d(k)} et 1er`; };

/** The season ahead, week by week, and what it rests on. */
export default function SeasonCard({ season, athlete, onAddRace }) {
  const { plan, shock, setShock, answerRace } = season;
  const [more, setMore] = useState(false);
  if (plan === undefined) return null;
  if (!plan) return <section className="card"><h2>Ton plan</h2><p className="mytrain-note">Tu as choisi la phase à la main. Remets « Automatique » dans Aujourd’hui, « Comprendre ma forme et mon plan », pour que l’app construise la saison.</p></section>;
  // One list: the races already added, and a verdict for every other weekend.
  const all = [...plan.choices, ...plan.weekends.filter(w => !w.race)].sort((x, y) => x.date.localeCompare(y.date)).slice(0, 14);
  const when = more ? all : all.slice(0, 6);
  const max = Math.max(...plan.weeks.map(w => w.planned), 1);
  return (
    <section className="card season">
      <h2>Ton plan</h2>
      <p className="season-lead">Construit sur tes {plan.habits.weeks} dernières semaines réelles{'\u00a0'}: {plan.habits.recent} de charge par semaine, {plan.habits.perWeek} jours de vélo.</p>
      {plan.assumptions.map(a => <p key={a} className="season-assume">{a}</p>)}
      <div className="season-choices">
        <h3>Quand courir ?</h3>
        <ul>
          {when.map(c => (
            <li key={c.date + (c.name || '')} className={c.go ? 'is-go' : 'is-no'}>
              <span className="season-date">{c.name ? d(c.date) : span(c.date)}</span>
              <div>
                <b><i className="season-dot" />{c.name ? `${c.go ? 'Cours' : 'Ne cours pas'}\u00a0: ${c.name}` : c.best ? 'Très bon week-end pour courir' : c.go ? 'Bon week-end pour courir' : 'Week-end sans course'}</b>
                <span>{c.reason}</span>
                {c.name && (c.by === 'you'
                  ? <button type="button" className="season-link" onClick={() => answerRace(c.date, null)}>Laisser l’app décider</button>
                  : <button type="button" className="season-link" onClick={() => answerRace(c.date, c.go ? 'skip' : 'run')}>{c.go ? 'Je préfère ne pas la courir' : 'Je la cours quand même'}</button>)}
              </div>
            </li>
          ))}
        </ul>
        {!more && all.length > 6 && <button type="button" className="season-link" onClick={() => setMore(true)}>Voir les week-ends suivants</button>}
        <p className="mytrain-note">Une course par week-end. L’avis suit tes sorties, et ta fatigue et ton sommeil à partir de deux jours avant. Tu gardes le dernier mot.</p>
      </div>
      <ol>
        {plan.weeks.map(w => (
          <li key={w.start} className={`is-${w.kind}`}>
            <span className="season-date">{d(w.start)}</span>
            <div>
              <b>{w.kind === 'shock' ? 'Bloc concentré' : w.kind === 'break' ? 'Coupure' : w.kind === 'light' ? 'Semaine légère' : w.kind === 'race' ? 'Semaine d’objectif' : w.label}</b>
              {w.focus.length > 0 && <span>{w.focus.join(', ')}</span>}
              {w.races.map(r => <span key={r.date + r.name} className="season-race"><Picto name="flag" size={14} /> {r.name}, {d(r.date)}</span>)}
              {w.kind === 'shock' && <span>4 séances courtes et intenses en 6 jours, puis une semaine légère. <button type="button" className="season-link" onClick={() => setShock(false)}>Mettre une semaine normale</button></span>}
              <i><em style={{ width: `${(w.planned / max) * 100}%` }} /></i>
            </div>
            <span className="season-load">{w.planned}<small>{h(w.minutes)}</small></span>
          </li>
        ))}
      </ol>
      {!shock && plan.weeks.some(w => w.label === 'Construction') && <p className="mytrain-note"><button type="button" className="season-link" onClick={() => setShock(true)}>Ajouter un bloc concentré (4 séances intenses en 6 jours)</button></p>}
      <p className="mytrain-note">À droite : la charge, puis les heures à vélo hors course. Le plan se recalcule après chaque sortie.</p>
      <details className="today-fold season-add">
        <summary><span className="today-fold-title">Ajouter une course</span></summary>
        <RaceForm onAdd={onAddRace} ftp={Number(athlete?.icu_ftp || athlete?.ftp) || null} weight={Number(athlete?.icu_weight || athlete?.weight) || null} cx={plan.weeks[0].label === 'Cyclo-cross'} />
      </details>
    </section>
  );
}
