import React, { useMemo } from 'react';
import { readTraining, hm } from '../services/personal';
import { localDayKey, mergeCalendar, isRace, dayOf } from '../services/dailyPlan';
import SeasonCard from './SeasonCard';
import LearnedCard from './LearnedCard';
import { useSeasonPlan } from '../services/useSeasonPlan';

const short = (key) => new Date(`${key}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'numeric' });

/** The athlete's training read against the athlete's own history, on one page. */
export default function MyTraining({ activities, wellness, events, plannedEvents, loading, recentCurve = null, yearCurve = null, athlete, onAddRace, more = [] }) {
  const today = localDayKey();
  const curves = useMemo(() => ({ list: [...(recentCurve?.list || []), ...(yearCurve?.list || [])] }), [recentCurve, yearCurve]);
  const r = useMemo(() => readTraining({ activities, wellness, curves, today }), [activities, wellness, curves, today]);
  const season = useSeasonPlan({ activities, wellness, events, plannedEvents, recentCurve, yearCurve });
  const race = useMemo(() => mergeCalendar(plannedEvents || [], events || []).filter(e => isRace(e) && dayOf(e) >= today)
    .sort((a, b) => dayOf(a).localeCompare(dayOf(b)))[0], [events, plannedEvents, today]);
  const raceDays = race ? Math.round((new Date(`${dayOf(race)}T12:00:00`) - new Date(`${today}T12:00:00`)) / 86400000) : null;

  if (!r.fitness && !activities?.length) {
    return <div className="card">{loading ? 'Chargement de tes sorties…' : 'Pas encore de sorties. Connecte Intervals.icu dans les réglages.'}</div>;
  }
  const max = Math.max(1, r.hold || 0, ...r.weeks.map(w => w.load));
  const rows = [
    ['Heures par semaine', hm(r.now.minutes), hm(r.before.minutes)],
    ['Charge par semaine', r.now.load, r.before.load],
    ['Jours roulés', r.now.days, r.before.days],
    ['Jours avec intensité', r.now.hard, r.before.hard],
    ['Sorties de 2 h et plus', r.now.long, r.before.long],
  ];
  return (
    <div className="mytrain">
      <section className="card mytrain-top">
        <h1>{r.headline || 'Ton entraînement'}</h1>
        <p>{r.fitnessText}{r.fitness?.form != null && ` Ta forme du jour est de ${r.fitness.form > 0 ? '+' : ''}${r.fitness.form}${r.fitness.form >= 5 ? ' : tu es frais' : r.fitness.form <= -10 ? ' : tu es fatigué' : ' : ni frais, ni fatigué'}.`}</p>
        {race && <p className="mytrain-race">{race.name || race.title} : {raceDays === 0 ? 'aujourd’hui' : raceDays === 1 ? 'demain' : `dans ${raceDays} jours`}</p>}
      </section>

      {r.todo.length > 0 && (
        <section className="card">
          <h2>Quoi faire maintenant</h2>
          <ol className="mytrain-todo">{r.todo.map(t => <li key={t.title}><b>{t.title}</b><span>{t.text}</span></li>)}</ol>
        </section>
      )}

      <SeasonCard season={season} athlete={athlete} onAddRace={onAddRace} />

      <LearnedCard activities={activities} wellness={wellness} responder={season.responder} trial={season.plan?.trial} />

      {r.power.length > 0 && (
        <section className="card">
          <h2>Ta puissance, comparée à ta meilleure année</h2>
          {r.power.map(p => (
            <div key={p.secs} className={`mytrain-power${r.weakest?.secs === p.secs ? ' is-weak' : ''}`}>
              <span>{p.label}</span>
              <div><i style={{ width: `${Math.min(100, p.pct)}%` }} /></div>
              <b>{p.now} W</b><small>sur {p.best}</small>
            </div>
          ))}
          <p className="mytrain-note">Meilleurs efforts des 42 derniers jours. {r.now.withPower < r.now.rides ? `Sur 4 semaines, ${r.now.withPower} de tes ${r.now.rides} sorties ont la puissance : un effort fait sans capteur ne compte pas ici.` : ''}</p>
        </section>
      )}

      <section className="card">
        <h2>Tes 8 dernières semaines</h2>
        <div className="mytrain-weeks" role="img" aria-label={`Charge par semaine : ${r.weeks.map(w => w.load).join(', ')}`}>
          {r.hold && <em style={{ bottom: `calc(20px + (100% - 40px) * ${r.hold / max})` }}></em>}
          {r.weeks.map(w => (
            <div key={w.start} className={w.current ? 'is-now' : ''}>
              <b>{w.load}</b><i style={{ height: `calc((100% - 40px) * ${w.load / max})` }} /><small>{short(w.start)}</small>
            </div>
          ))}
        </div>
        <p className="mytrain-note">Charge par semaine, à partir du lundi indiqué. La dernière est en cours.{r.hold ? ` Le trait, à ${Math.round(r.hold / 10) * 10}, est ce qu’il faut pour garder ta condition.` : ''}</p>
        <table className="mytrain-table">
          <thead><tr><th /><th>4 dern. sem.</th><th>4 d’avant</th></tr></thead>
          <tbody>{rows.map(([l, a, b]) => <tr key={l}><td>{l}</td><td>{a}</td><td>{b}</td></tr>)}</tbody>
        </table>
        {r.now.zones && (
          <>
            <div className="mytrain-zones" role="img" aria-label={`Facile ${r.now.zones.low} %, moyen ${r.now.zones.mid} %, dur ${r.now.zones.high} %`}>
              <i className="low" style={{ flexGrow: r.now.zones.low }} /><i className="mid" style={{ flexGrow: r.now.zones.mid }} /><i className="high" style={{ flexGrow: r.now.zones.high }} />
            </div>
            <p className="mytrain-note">Ton temps depuis 4 semaines : {r.now.zones.low} % facile, {r.now.zones.mid} % moyen, {r.now.zones.high} % au seuil et au-dessus. Un jour compte comme intense dès 15 min à ce niveau.</p>
          </>
        )}
      </section>

      <details className="card today-fold">
        <summary><span className="today-fold-title">Plus de détails</span></summary>
        <div className="mytrain-more">{more.map(([label, go]) => <button key={label} type="button" className="btn" onClick={go}>{label}</button>)}</div>
      </details>
    </div>
  );
}
