/**
 * Pushes today's decision to the backend so the widgets (Scriptable on iOS,
 * GNOME extension) can read it without the app being open. `context` carries
 * what the morning cron needs to recompute the day server-side.
 * Silently no-ops when the user is not signed in to the backend.
 */

import { backendService } from './backend-api';

const LAST_KEY = 'coach_widget_last_v2';
const WATCH_KEY = 'coach_watch_last';

export async function pushWidgetSnapshot(snapshot, context = null) {
  if (!backendService.isAuthenticated()) return null;
  // generatedAt changes every time — compare the rest to skip identical pushes.
  const { generatedAt, ...rest } = snapshot;
  const sig = JSON.stringify([rest, context]);
  try {
    if (localStorage.getItem(LAST_KEY) === sig) return JSON.parse(localStorage.getItem(WATCH_KEY) || 'null');
  } catch { /* storage unavailable */ }
  try {
    const { watch = null } = await backendService.saveWidgetSnapshot(snapshot, context) || {};
    // A failed send is tried again the next time the app opens.
    try { if (watch?.status !== 'error') localStorage.setItem(LAST_KEY, sig); localStorage.setItem(WATCH_KEY, JSON.stringify(watch)); } catch { /* ignore */ }
    return watch;
  } catch (err) {
    console.warn('[widget] snapshot push failed:', err.message);
    return { status: 'error' };
  }
}

function apiBase() {
  const base = process.env.REACT_APP_API_URL || 'http://localhost:3001/api';
  const abs = /^https?:/.test(base) ? base : `${window.location.origin}${base.startsWith('/') ? '' : '/'}${base}`;
  return abs.replace(/\/$/, '');
}

export const widgetFeedUrl = (token) => `${apiBase()}/widget/feed/${token}`;
export const claudeConnectorUrl = () => `${apiBase()}/mcp`;
