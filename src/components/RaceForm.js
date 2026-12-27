import React, { useState } from 'react';
import { readCourse, courseText } from '../services/raceCourse';
import { localDayKey } from '../services/dailyPlan';

/** A race the plan is built around. The GPX tells what its course asks for. */
export default function RaceForm({ onAdd, ftp, weight, cx = false }) {
  const [f, setF] = useState({ name: '', date: '', priority: 'B', discipline: cx ? 'cx' : 'road', laps: 1 });
  const [gpx, setGpx] = useState(null);
  const [msg, setMsg] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  let course = null; let bad = null;
  if (gpx) { try { course = readCourse(gpx, { ftp: ftp || 250, weight: weight || 72, laps: Number(f.laps) || 1 }); } catch (err) { bad = err.message; } }

  const submit = async (e) => {
    e.preventDefault();
    await onAdd({
      title: f.name.trim(), name: f.name.trim(), start_date_local: `${f.date}T00:00:00`, date: f.date, type: 'Ride', kind: 'race',
      priority: f.priority, discipline: f.discipline, raceProfile: course, source: 'race-form',
      notes: [f.discipline === 'cx' ? 'Cyclo-cross' : 'Route', course && courseText(course)].filter(Boolean).join('. '),
    });
    setMsg(`${f.name.trim()} est ajoutée. Ton plan est refait autour.`);
    setF({ ...f, name: '', date: '' }); setGpx(null);
  };

  return (
    <form className="race-form" onSubmit={submit}>
      <label><span>Nom</span><input required value={f.name} onChange={set('name')} placeholder="Cyclo-cross de…" /></label>
      <label><span>Date</span><input required type="date" min={localDayKey()} value={f.date} onChange={set('date')} /></label>
      <label><span>Discipline</span>
        <select value={f.discipline} onChange={set('discipline')}><option value="cx">Cyclo-cross</option><option value="road">Route</option></select>
      </label>
      <label><span>Importance</span>
        <select value={f.priority} onChange={set('priority')}>
          <option value="A">Objectif : semaine allégée avant</option><option value="B">Importante</option><option value="C">Pour s’entraîner</option>
        </select>
      </label>
      <label><span>Parcours GPX (facultatif)</span>
        <input type="file" accept=".gpx,application/gpx+xml" onChange={async e => { const x = e.target.files?.[0]; setGpx(x ? await x.text() : null); }} />
      </label>
      {gpx && <label><span>Nombre de tours</span><input type="number" min="1" max="60" value={f.laps} onChange={set('laps')} /></label>}
      {course && <p className="race-form-course">{courseText(course)}{course.demand ? ` Le plan travaillera ces efforts dans les 5 semaines avant.` : ''}</p>}
      {bad && <p className="race-form-bad" role="alert">{bad}</p>}
      <button type="submit" className="btn btn-primary">Ajouter la course</button>
      {msg && <p role="status">{msg}</p>}
    </form>
  );
}
