import React, { useMemo, useState } from 'react';
import { powerStory, spanText } from '../services/powerReading';

const W = 340; const H = 210; const L = 34; const B = 24; const T = 8;
const TICKS = [[5, '5 s'], [30, '30 s'], [60, '1 min'], [300, '5 min'], [1200, '20 min'], [3600, '1 h']];
const STATE = { up: 'au-dessus', same: 'comme d’habitude', down: 'en dessous', unknown: 'pas assez mesuré' };
const label = (s) => (s < 60 ? `${s} s` : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} h${s % 3600 ? ` ${String(Math.round((s % 3600) / 60)).padStart(2, '0')}` : ''}`);
const mon = (k) => new Date(`${k}T12:00:00`).toLocaleDateString('fr-FR', { month: 'short' });

/** Six weeks against the usual curve and the best of the year, on a log time scale. */
function Curve({ reading }) {
  const [at, setAt] = useState(300);
  const g = useMemo(() => {
    const keep = (c) => c.filter(p => p.secs >= 5 && p.secs <= 3600);
    const now = keep(reading.windows[0].curve); const usual = keep(reading.usualCurve); const year = keep(reading.year);
    const top = Math.max(...[...now, ...usual, ...year].map(p => p.watts), 1); const max = Math.ceil(top / 200) * 200;
    const x = (s) => L + (Math.log(s / 5) / Math.log(720)) * (W - L - 6); const y = (w) => T + (1 - w / max) * (H - T - B);
    const line = (c) => c.map((p, i) => `${i ? 'L' : 'M'}${x(p.secs).toFixed(1)} ${y(p.watts).toFixed(1)}`).join('');
    return { now, usual, year, max, x, y, line };
  }, [reading]);
  const val = (c) => { if (!c.length) return null; const p = c.reduce((b, q) => (Math.abs(Math.log(q.secs / at)) < Math.abs(Math.log(b.secs / at)) ? q : b)); return Math.abs(p.secs - at) <= at * 0.12 ? Math.round(p.watts) : null; };
  const pick = (e) => {
    const r = e.currentTarget.getBoundingClientRect(); const px = ((e.clientX - r.left) / r.width) * W;
    const s = 5 * Math.exp(Math.min(1, Math.max(0, (px - L) / (W - L - 6))) * Math.log(720));
    setAt(g.now.reduce((b, q) => (Math.abs(Math.log(q.secs / s)) < Math.abs(Math.log(b.secs / s)) ? q : b)).secs);
  };
  const v = [['now', '6 dernières semaines', val(g.now)], ['usual', 'ton habitude', val(g.usual)], ['year', 'meilleur sur un an', val(g.year)]].filter(x => x[2]);
  return (
    <>
      <p className="pc-read"><b>{label(at)}</b>{v.map(([k, t, w]) => <span key={k}><i className={k} />{w} W<small>{t}</small></span>)}</p>
      <svg viewBox={`0 0 ${W} ${H}`} className="pc-chart" role="img" aria-label="Courbe de puissance : 6 dernières semaines, habitude et meilleur sur un an" onPointerDown={pick} onPointerMove={(e) => { if (e.buttons || e.pointerType === 'mouse') pick(e); }}>
        {Array.from({ length: g.max / 200 + 1 }, (_, i) => i * 200).map(w => <g key={w}><line x1={L} x2={W - 6} y1={g.y(w)} y2={g.y(w)} className="pc-grid" /><text x={L - 5} y={g.y(w) + 4} textAnchor="end">{w}</text></g>)}
        {TICKS.map(([s, t]) => <text key={s} x={g.x(s)} y={H - 6} textAnchor={s === 5 ? 'start' : s === 3600 ? 'end' : 'middle'}>{t}</text>)}
        <line x1={g.x(at)} x2={g.x(at)} y1={T} y2={H - B} className="pc-at" />
        <path d={g.line(g.year)} className="pc-year" /><path d={g.line(g.usual)} className="pc-usual" /><path d={g.line(g.now)} className="pc-now" />
      </svg>
    </>
  );
}

/** Best of each six-week window, oldest first. */
function Trend({ r }) {
  const vals = r.series.filter(s => s.watts).map(s => s.watts); const max = Math.max(...vals); const min = Math.min(...vals) * 0.85;
  return (
    <div className="pc-trend" role="img" aria-label={r.series.map(s => `${mon(s.to)} ${s.watts ? `${s.watts} W` : 'rien'}`).join(', ')}>
      {r.series.map((s, i) => <div key={s.from}><small>{s.watts || ''}</small><i className={i === r.series.length - 1 ? 'now' : ''} style={{ height: s.watts ? `${8 + ((s.watts - min) / (max - min || 1)) * 38}px` : '2px' }} /><span>{mon(s.to)}</span></div>)}
    </div>
  );
}

export default function PowerCurves({ reading, fitness }) {
  const [open, setOpen] = useState(null);
  const story = useMemo(() => powerStory(reading, fitness), [reading, fitness]);
  if (!reading) return null;
  return (
    <section className="card pc">
      <h2>Tes courbes de puissance</h2>
      <Curve reading={reading} />
      {story.length > 0 && <ul className="pc-story">{story.map(s => <li key={s}>{s}</li>)}</ul>}
      <div className="pc-rows">
        {reading.rows.map(r => (
          <div key={r.secs} className={`pc-row is-${r.state || 'none'}`}>
            <button type="button" aria-expanded={open === r.secs} onClick={() => setOpen(open === r.secs ? null : r.secs)}>
              <span><b>{r.label}</b><small>{r.name}</small></span>
              <span><b>{r.now} W</b><small>{r.kg ? `${r.kg.toFixed(1).replace('.', ',')} W/kg` : ''}</small></span>
              <span><b>{r.usual ? `${r.usual} W` : ''}</b><small>{r.usual ? 'd’habitude' : ''}</small></span>
              <em>{r.state ? STATE[r.state] : ''}</em>
            </button>
            {open === r.secs && (
              <div className="pc-more">
                <Trend r={r} />
                <p>Ton meilleur sur un an : {r.best} W{r.bestTo ? `, ${spanText(r)}` : ''}. Utile pour {r.use}.</p>
              </div>
            )}
          </div>
        ))}
      </div>
      <p className="mytrain-note">« D’habitude » : ton meilleur effort d’une période normale de 6 semaines, sur les 11 derniers mois. Touche une ligne pour voir son évolution, ou la courbe pour lire une durée.</p>
      {reading.model && <p className="mytrain-note">Estimation sur tes efforts de 3 à 20 min : tu tiens longtemps autour de {reading.model.cp} W, avec {String(reading.model.reserve).replace('.', ',')} kJ de réserve au-dessus. C’est un minimum si ces efforts n’étaient pas à fond.</p>}
    </section>
  );
}
