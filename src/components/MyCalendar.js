import React, { useMemo, useState } from 'react';
import Picto from './Pictos';
import { useSeasonPlan } from '../services/useSeasonPlan';
import { TYPE_LABELS, mergeCalendar, isRace, isRestDay, dayOf, localDayKey, sessionMinutes } from '../services/dailyPlan';
import { addDays, mondayOf, dayKey, loadOf, minutesOf, wattsOf, hrOf, isRide, hm } from '../services/personal';
import { isHardActivity } from '../services/coachEngine';

const DAYS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];
const fmt = (key, opts) => new Date(`${key}T12:00:00`).toLocaleDateString('fr-FR', opts);

/** Past days show what was ridden, coming days what is planned. */
export default function MyCalendar({ activities = [], hiddenRides = [], events = [], plannedEvents = [], wellness = [], recentCurve = null, yearCurve = null, onOpenRide, onRemovePlannedEvent, onAdd }) {
  const today = localDayKey();
  const [selected, setSelected] = useState(today);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [open, setOpen] = useState(null);
  const auto = useSeasonPlan({ activities, wellness, events, plannedEvents, recentCurve, yearCurve });
  const coming = useMemo(() => new Map((auto?.weeks || []).flatMap(w => w.days).filter(d => d.date >= today && !d.fixed && !d.race).map(d => [d.date, d])), [auto, today]);

  const done = useMemo(() => {
    const m = new Map();
    const add = (a) => { const k = dayKey(a); if (k) m.set(k, [...(m.get(k) || []), a]); };
    activities.forEach(add); hiddenRides.forEach(a => add({ ...a, _hidden: true }));
    m.forEach(l => l.sort((a, b) => String(a.start_date_local).localeCompare(String(b.start_date_local))));
    return m;
  }, [activities, hiddenRides]);
  const plan = useMemo(() => {
    const m = new Map();
    mergeCalendar(plannedEvents, events, { auto: true }).map(e => (e._sent ? { ...e, ...e._sent, workoutBlocks: null } : e)).forEach(e => { const k = dayOf(e); if (k) m.set(k, [...(m.get(k) || []), e]); });
    return m;
  }, [events, plannedEvents]);

  const first = mondayOf(`${month}-01`);
  const cells = Array.from({ length: 42 }, (_, i) => addDays(first, i)).filter((k, i) => i < 35 || addDays(first, 35).slice(0, 7) === month);
  const moveMonth = (n) => {
    const d = new Date(`${month}-15T12:00:00`); d.setMonth(d.getMonth() + n);
    const next = localDayKey(d).slice(0, 7);
    setMonth(next); setSelected(next === today.slice(0, 7) ? today : `${next}-01`);
  };

  const monday = mondayOf(selected);
  const week = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const weekActs = week.flatMap(k => done.get(k) || []).filter(a => !a._hidden);
  const total = { min: weekActs.reduce((s, a) => s + minutesOf(a), 0), load: Math.round(weekActs.reduce((s, a) => s + loadOf(a), 0)) };

  const mark = (k) => {
    const acts = done.get(k) || []; const load = acts.reduce((s, a) => s + loadOf(a), 0);
    const evs = plan.get(k) || [];
    return {
      race: evs.some(isRace), planned: k >= today && !acts.length && (evs.length ? evs.some(e => !isRace(e) && !isRestDay(e)) : (coming.get(k)?.type || 'rest') !== 'rest'),
      size: acts.length ? (load >= 120 ? 3 : load >= 50 ? 2 : 1) : 0, hard: acts.some(a => !a._hidden && isHardActivity(a)),
    };
  };

  return (
    <div className="mycal">
      <div className="mycal-head">
        <h1 className="page-title">{fmt(`${month}-15`, { month: 'long', year: 'numeric' })}</h1>
        <button type="button" onClick={() => moveMonth(-1)} aria-label="Mois précédent">‹</button>
        <button type="button" className="mycal-today" onClick={() => { setMonth(today.slice(0, 7)); setSelected(today); }}>Aujourd’hui</button>
        <button type="button" onClick={() => moveMonth(1)} aria-label="Mois suivant">›</button>
      </div>

      <section className="card mycal-month">
        <div className="mycal-grid mycal-names" aria-hidden="true">{DAYS.map((d, i) => <span key={i}>{d}</span>)}</div>
        <div className="mycal-grid">
          {cells.map(k => {
            const m = mark(k);
            return (
              <button key={k} type="button" onClick={() => { setSelected(k); if (k.slice(0, 7) !== month) setMonth(k.slice(0, 7)); }}
                aria-pressed={k === selected} aria-label={`${fmt(k, { weekday: 'long', day: 'numeric', month: 'long' })}${m.size ? ', roulé' : ''}${m.planned ? ', séance prévue' : ''}${m.race ? ', course' : ''}`}
                className={`mycal-cell${week.includes(k) ? ' in-week' : ''}${k === today ? ' is-today' : ''}${k.slice(0, 7) !== month ? ' is-out' : ''}`}>
                <span>{Number(k.slice(8))}</span>
                <i className={`mycal-dot s${m.size}${m.hard ? ' is-hard' : ''}${m.planned ? ' is-plan' : ''}`} />
                {m.race && <Picto name="flag" size={13} className="mycal-flag" />}
              </button>
            );
          })}
        </div>
        <div className="mycal-legend">
          <span><i className="mycal-dot s2" /> roulé</span><span><i className="mycal-dot s2 is-hard" /> avec intensité</span>
          <span><i className="mycal-dot is-plan" /> prévu</span><span><Picto name="flag" size={13} /> course</span>
        </div>
      </section>

      <section className="card mycal-week">
        <header>
          <h2>{`${fmt(monday, { day: 'numeric', month: 'short' })} au ${fmt(week[6], { day: 'numeric', month: 'short' })}`}</h2>
          {weekActs.length > 0 && <span>{hm(total.min)} · charge {total.load}</span>}
        </header>
        {week.map(k => {
          const acts = done.get(k) || []; const evs = plan.get(k) || [];
          const races = evs.filter(isRace); const sessions = evs.filter(e => !isRace(e));
          const showPlan = k > today || (k === today && !acts.length);
          return (
            <div key={k} className={`mycal-day${k === today ? ' is-today' : ''}`}>
              <div className="mycal-date"><b>{Number(k.slice(8))}</b>{fmt(k, { weekday: 'short' }).replace('.', '')}</div>
              <div className="mycal-items">
                {races.map((e, i) => <div key={`r${i}`} className="mycal-race"><Picto name="flag" size={16} /> {e.name || e.title}</div>)}
                {acts.map(a => (a._hidden ? (
                  <div key={a.id} className="mycal-none">Sortie enregistrée sur Strava, détails masqués par Strava</div>
                ) : (
                  <button key={a.id} type="button" className={`mycal-ride${isHardActivity(a) ? ' is-hard' : ''}`} disabled={!isRide(a)} onClick={() => onOpenRide(a.id)}>
                    <span className="mycal-ride-name">{a.name || 'Sortie'}</span>
                    <span className="mycal-ride-meta">
                      {[hm(minutesOf(a)), wattsOf(a) && `${Math.round(wattsOf(a))} W`, hrOf(a) && `${Math.round(hrOf(a))} bpm`].filter(Boolean).join(' · ')}
                    </span>
                    {loadOf(a) > 0 && <span className="mycal-ride-load">{Math.round(loadOf(a))}</span>}
                  </button>
                )))}
                {showPlan && sessions.map((e, i) => {
                  const id = `${k}-${i}`; const min = sessionMinutes(e); const rest = isRestDay(e);
                  return (
                    <div key={id} className="mycal-plan">
                      <button type="button" onClick={() => setOpen(open === id ? null : id)} aria-expanded={open === id}>
                        <span className="mycal-ride-name">{e.name || e.title}</span>
                        <span className="mycal-ride-meta">{rest ? 'Repos' : `Prévu${min ? ` · ${hm(min)}` : ''}`}</span>
                      </button>
                      {open === id && (
                        <div className="mycal-plan-more">
                          <p>{e.description || e.notes || 'Pas de détail.'}</p>
                          {e._local && <button type="button" className="btn" onClick={() => onRemovePlannedEvent(e.id)}>Supprimer</button>}
                        </div>
                      )}
                    </div>
                  );
                })}
                {!showPlan && !acts.length && <div className="mycal-none">{sessions.some(e => !isRestDay(e)) ? `Pas roulé (prévu : ${sessions.find(e => !isRestDay(e)).name || sessions.find(e => !isRestDay(e)).title})` : 'Repos'}</div>}
                {showPlan && !evs.length && (coming.get(k) && coming.get(k).type !== 'rest' ? (
                  <div className="mycal-plan">
                    <button type="button" onClick={() => setOpen(open === k ? null : k)} aria-expanded={open === k}>
                      <span className="mycal-ride-name">{TYPE_LABELS[coming.get(k).type]}</span>
                      <span className="mycal-ride-meta">Plan · {hm(coming.get(k).minutes)}</span>
                    </button>
                    {open === k && <div className="mycal-plan-more"><p>{coming.get(k).reason || 'Séance du plan.'} Le détail arrive dans la semaine, selon ta forme.</p></div>}
                  </div>
                ) : <div className="mycal-none">{coming.get(k)?.reason || (coming.has(k) ? 'Repos' : 'Rien de prévu')}</div>)}
              </div>
            </div>
          );
        })}
        <button type="button" className="btn mycal-add" onClick={onAdd}>Ajouter une séance</button>
      </section>
    </div>
  );
}
