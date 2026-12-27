/**
 * iOS home-screen / lock-screen widget, run by the free Scriptable app.
 * Settings fills in the feed URL (tokenized) and the app URL, the user pastes it
 * into a new Scriptable script and adds a Scriptable widget pointing at it.
 *
 * The template avoids backticks and "${" so it can live in a String.raw literal.
 */

const TEMPLATE = String.raw`// Coach Center — widget iPhone (Scriptable), version 2
// Petit, moyen, grand + écran verrouillé.
const FEED = "__FEED_URL__";
const APP = "__APP_URL__";

const dyn = (light, dark) => Color.dynamic(new Color(light), new Color(dark));
const C = {
  bg: dyn("#fbfcf3", "#14201a"), text: dyn("#1b2e22", "#f0f4e6"), muted: dyn("#5d6e60", "#a9b8a6"),
  line: dyn("#d9e2b5", "#2c3d33"), green: dyn("#437821", "#9ccc65"), orange: dyn("#b8421a", "#ff9a6b"),
};
const ZC = { Z1: "#a9b8a6", Z2: "#6fa544", Z3: "#d9b02c", Z4: "#e88a2c", Z5: "#e35d2c", Z6: "#c0392b", Z7: "#8e44ad" };

async function load() {
  const fm = FileManager.local();
  const cache = fm.joinPath(fm.cacheDirectory(), "coach-center-widget.json");
  try {
    const r = new Request(FEED);
    r.timeoutInterval = 20;
    const j = await r.loadJSON();
    if (j && j.snapshot) {
      fm.writeString(cache, JSON.stringify(j));
      return j.snapshot;
    }
  } catch (e) { /* offline: fall back to cache */ }
  if (fm.fileExists(cache)) {
    try { return JSON.parse(fm.readString(cache)).snapshot; } catch (e) { return null; }
  }
  return null;
}

function dayKey(add) {
  const d = new Date();
  d.setDate(d.getDate() + (add || 0));
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
const noon = (k) => new Date(k + "T12:00:00");
const dayName = (k) => ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."][noon(k).getDay()];
const hm = (m) => !m ? "" : m < 60 ? m + " min" : Math.floor(m / 60) + " h" + (m % 60 ? " " + String(m % 60).padStart(2, "0") : "");

// The plan holds the coming week, so the right day shows even before the morning update.
function resolve(s) {
  if (!s) return {};
  const t = dayKey(0);
  const days = s.days || [];
  const today = s.date === t ? s.session : days.find(d => d.date === t);
  return { today: today || null, done: s.date === t ? s.done : null, next: days.find(d => d.date === dayKey(1)) || null, after: days.filter(d => d.date > t) };
}

function zoneBar(zones, w, h) {
  const dc = new DrawContext();
  dc.size = new Size(w, h);
  dc.opaque = false;
  dc.respectScreenScale = true;
  const total = zones.reduce((s, z) => s + z[1], 0) || 1;
  let x = 0;
  for (const z of zones) {
    const bw = (z[1] / total) * w;
    const n = parseInt(String(z[0]).slice(1), 10) || 2;
    const bh = h * Math.min(1, 0.25 + n * 0.125);
    dc.setFillColor(new Color(ZC[z[0]] || ZC.Z2));
    dc.fillRect(new Rect(x, h - bh, Math.max(bw - 0.6, 0.6), bh));
    x += bw;
  }
  return dc.getImage();
}

function text(stack, str, size, color, weight, lines) {
  const t = stack.addText(String(str));
  t.font = weight === "bold" ? Font.boldSystemFont(size) : weight === "semi" ? Font.semiboldSystemFont(size) : Font.systemFont(size);
  t.textColor = color || C.text;
  t.lineLimit = lines || 1;
  t.minimumScaleFactor = 0.75;
  return t;
}

function meta(d) {
  if (!d) return "";
  if (d.kind === "rest") return "Pas de vélo";
  if (d.kind === "race") return "Jour de course";
  return hm(d.minutes);
}

function weekendText(s) {
  const we = s.weekend;
  if (!we || we.date < dayKey(0)) return null;
  if (we.race) return "Week-end : " + (we.go ? "cours " : "ne cours pas ") + we.race;
  return "Week-end : " + (we.best ? "très bon pour courir" : we.go ? "bon pour courir" : "pas de course");
}

function block(w, d, small, lines) {
  text(w, d.kind === "race" ? "Course : " + d.title : d.title, small ? 16 : 19, C.text, "bold", 2);
  w.addSpacer(2);
  text(w, meta(d), 13, C.muted);
  if (d.zones && d.zones.length) {
    w.addSpacer(6);
    const bw = small ? 126 : 300;
    const img = w.addImage(zoneBar(d.zones, bw, small ? 18 : 24));
    img.imageSize = new Size(bw, small ? 18 : 24);
  }
  const list = (d.lines || []).slice(0, lines);
  if (list.length) w.addSpacer(6);
  for (const l of list) text(w, small ? l.replace(" séries de ", "×").replace(/ W .*$/, " W") : l, small ? 12 : 13, C.text);
}

async function build() {
  const s = await load();
  const family = config.widgetFamily || "large";
  const w = new ListWidget();
  w.url = APP;
  w.refreshAfterDate = new Date(Date.now() + 30 * 60 * 1000);
  const r = resolve(s);
  // Once ridden, what matters is the next session.
  const show = r.done && r.next ? r.next : r.today;
  const head = r.done && r.next ? "Demain" : "Aujourd'hui";

  // ── Lock screen ──
  if (family === "accessoryInline") {
    w.addText(show ? (r.done && r.next ? "Demain : " : "") + show.title + (show.minutes ? " · " + hm(show.minutes) : "") : "Coach Center");
    return w;
  }
  if (family === "accessoryCircular") {
    const st = w.addStack();
    st.layoutVertically();
    st.centerAlignContent();
    st.addText(r.done ? "✓" : show && show.minutes ? String(show.minutes) : "—").font = Font.boldSystemFont(18);
    st.addText(r.done ? "fait" : show && show.minutes ? "min" : "repos").font = Font.systemFont(10);
    return w;
  }
  if (family === "accessoryRectangular") {
    w.addText(head + (show && show.minutes ? " · " + hm(show.minutes) : "")).font = Font.systemFont(12);
    const t = w.addText(show ? show.title : "Coach Center");
    t.font = Font.boldSystemFont(14);
    t.lineLimit = 1;
    if (show && show.lines && show.lines[0]) { const l = w.addText(show.lines[0]); l.font = Font.systemFont(12); l.lineLimit = 1; }
    return w;
  }

  // ── Home screen ──
  w.backgroundColor = C.bg;
  w.setPadding(14, 16, 14, 16);
  if (!show) {
    text(w, "Coach Center", 15, C.green, "bold");
    w.addSpacer(4);
    text(w, "Ouvre l'app une fois pour recevoir ta séance.", 13, C.muted, null, 3);
    return w;
  }

  const small = family === "small";
  const h = w.addStack();
  h.centerAlignContent();
  text(h, head, 13, C.green, "semi");
  h.addSpacer();
  if (r.done) text(h, small ? "✓ " + hm(r.done.minutes) : "✓ Fait aujourd'hui : " + hm(r.done.minutes), 12, C.muted);
  w.addSpacer(4);
  block(w, show, small, small ? 1 : family === "medium" ? 1 : 4);
  const we = weekendText(s);

  if (family === "large") {
    if (s.date === dayKey(0) && !r.done && s.session && s.session.changes && s.session.changes.length) {
      w.addSpacer(4);
      text(w, "Adapté aujourd'hui : " + s.session.changes.join(", "), 12, C.orange, null, 2);
    }
    w.addSpacer(10);
    for (const d of r.after.filter(x => x !== show).slice(0, 5)) {
      const row = w.addStack();
      row.centerAlignContent();
      const n = row.addStack();
      n.size = new Size(40, 20);
      text(n, dayName(d.date), 13, C.muted);
      n.addSpacer();
      text(row, d.title, 14, d.kind === "rest" ? C.muted : C.text, d.kind === "race" ? "bold" : null);
      row.addSpacer();
      if (d.minutes && d.kind === "workout") text(row, hm(d.minutes), 13, C.muted);
      w.addSpacer(3);
    }
  }
  w.addSpacer();
  if (we && !small) text(w, we, 13, s.weekend.go ? C.green : C.muted, "semi");
  return w;
}

const widget = await build();
if (config.runsInWidget || config.runsInAccessoryWidget) Script.setWidget(widget);
else await widget.presentLarge();
Script.complete();
`;

export function buildScriptableWidget(feedUrl, appUrl) {
  return TEMPLATE.replace('__FEED_URL__', feedUrl).replace('__APP_URL__', appUrl);
}
