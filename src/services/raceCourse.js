/** What a race course asks for, read from its GPX: distance, climbs, and how long each one takes this rider. */
const R = 6371000; const rad = (d) => (d * Math.PI) / 180;
const dist = (a, b) => {
  const s = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
};

/** Track or route points: [{ lat, lon, ele }]. Plain text parsing, so it also runs without a browser. */
export function gpxPoints(xml) {
  const out = [];
  const re = /<(trkpt|rtept)\b([^>]*?)(\/>|>([\s\S]*?)<\/\1>)/g; let m;
  while ((m = re.exec(String(xml || '')))) {
    const lat = Number(/\blat="([^"]+)"/.exec(m[2])?.[1]); const lon = Number(/\blon="([^"]+)"/.exec(m[2])?.[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const ele = /<ele>\s*([-\d.]+)\s*<\/ele>/.exec(m[4] || '')?.[1];
    out.push({ lat, lon, ele: ele == null ? null : Number(ele) });
  }
  return out;
}

/** Seconds to ride `meters` at `grade` with `watts`, still air. */
export function climbSeconds(meters, grade, watts, weight = 72) {
  const mass = weight + 9; let v = 5;
  for (let i = 0; i < 40; i++) {
    const p = v * (mass * 9.81 * (grade + 0.006) + 0.2 * v * v);
    const dp = mass * 9.81 * (grade + 0.006) + 0.6 * v * v;
    v = Math.max(1, v - (p - watts) / Math.max(1, dp));
  }
  return meters / v;
}

export function readCourse(xml, { ftp = 250, weight = 72, laps = 1 } = {}) {
  const pts = gpxPoints(xml);
  if (pts.length < 10) throw new Error('Ce fichier GPX ne contient pas de tracé lisible');
  // One point every 20 m, elevation smoothed over 100 m: raw GPS height invents climbs.
  const step = 20; const line = []; let total = 0; let next = 0;
  const cum = pts.map((p, i) => { if (i) total += dist(pts[i - 1], p); return total; });
  for (let i = 1, d = 0; i < pts.length; i++) {
    for (; d <= cum[i]; d = next) {
      const span = cum[i] - cum[i - 1]; const f = span ? (d - cum[i - 1]) / span : 0;
      const a = pts[i - 1].ele; const b = pts[i].ele;
      line.push({ d, e: a == null || b == null ? null : a + (b - a) * f }); next = d + step;
    }
  }
  const hasEle = line.filter(p => p.e != null).length > line.length * 0.9;
  const h = line.map((_, i) => { const w = line.slice(Math.max(0, i - 2), i + 3).map(p => p.e).filter(e => e != null); return w.length ? w.reduce((s, x) => s + x, 0) / w.length : 0; });
  let up = 0; const climbs = [];
  if (hasEle) {
    let anchor = h[0]; // 1 m of hysteresis on the total ascent
    h.forEach(e => { if (e > anchor + 1) { up += e - anchor; anchor = e; } else if (e < anchor) anchor = e; });
    let s = null; let top = 0;
    const close = () => {
      const gain = h[top] - h[s]; const len = (top - s) * step; const grade = len ? gain / len : 0;
      if (gain >= 5 && grade >= 0.025) climbs.push({ at: Math.round(s * step), meters: len, gain: Math.round(gain), grade: Math.round(grade * 1000) / 10, seconds: Math.round(climbSeconds(len, grade, ftp * (len < 400 ? 1.3 : len < 1200 ? 1.12 : 1), weight)) });
      s = null;
    };
    for (let i = 1; i < h.length; i++) {
      if (s == null) { if (h[i] - h[i - 1] > step * 0.025) { s = i - 1; top = i; } continue; }
      if (h[i] >= h[top]) top = i;
      else if (h[top] - h[i] > Math.max(3, (h[top] - h[s]) * 0.15) || (i - top) * step > 200) close();
    }
    if (s != null) close();
  }
  const n = Math.max(1, Math.round(laps)); const key = [...climbs].sort((a, b) => b.gain - a.gain).slice(0, 8);
  const work = key.reduce((s, c) => s + c.seconds, 0);
  // The typical decisive effort: climb time weighted by its share of the climbing.
  const typical = work ? Math.round(key.reduce((s, c) => s + c.seconds * c.seconds, 0) / work) : 0;
  const perKm = total ? up / (total / 1000) : 0;
  const demand = !climbs.length || perKm < 5 ? null : typical >= 480 ? 'threshold' : typical >= 120 ? 'vo2' : 'anaerobic';
  return { km: Math.round((total / 1000) * n * 10) / 10, up: Math.round(up * n), laps: n, climbs: climbs.length * n, typical, demand, hasEle };
}

const mins = (s) => (s >= 90 ? `${Math.round(s / 60)} min` : `${Math.round(s / 5) * 5} s`);
export function courseText(c) {
  if (!c) return '';
  if (!c.hasEle) return `${c.km} km, sans altitude dans le fichier : les montées ne sont pas lues.`;
  return `${c.km} km, ${c.up} m de montée${c.climbs ? `, ${c.climbs} montée${c.climbs > 1 ? 's' : ''}, les plus marquantes d’environ ${mins(c.typical)}` : ', sans vraie montée'}.`;
}
