import { useEffect, useState } from 'react';
import persistence from './persistence';
import { intervalsService } from './intervals';
import { backendService } from './backend-api';
import { profileFromData, weekRanges } from './responderProfile';
import { localDayKey } from './dailyPlan';

const TTL_DAYS = 7;
const HISTORY_DAYS = 730;

async function compute() {
  if (intervalsService.isConfigured()) {
    try {
      const newest = localDayKey(); const oldest = localDayKey(new Date(Date.now() - HISTORY_DAYS * 86400000));
      const [acts, curves] = await Promise.all([intervalsService.getActivities(oldest, newest), intervalsService.getPowerCurves(weekRanges(oldest, newest))]);
      return profileFromData(acts || [], curves);
    } catch (err) { if (!backendService.isAuthenticated()) throw err; }
  }
  // No key on this device: the server reads Intervals.icu and sends back the result only.
  return backendService.isAuthenticated() ? (await backendService.getResponderProfile()).profile : null;
}

let pending = null; // one request, however many views ask

/** How the last two years of training blocks changed this athlete's power. */
export function useResponderProfile() {
  const [state, setState] = useState({ status: 'loading', profile: null });
  useEffect(() => {
    let alive = true;
    const set = (s) => { if (alive) setState(s); };
    (async () => {
      const cached = await persistence.getPref('responder-profile', null).catch(() => null);
      // An unfinished profile is read again each time: it may be ready now.
      if (cached?.profile?.ready && cached.computedAt && Date.now() - new Date(cached.computedAt).getTime() < TTL_DAYS * 86400000) { set({ status: 'ok', profile: cached.profile }); return; }
      if (cached?.profile) set({ status: 'ok', profile: cached.profile });
      try {
        pending = pending || compute().finally(() => { pending = null; });
        const profile = await pending;
        if (profile) persistence.savePref('responder-profile', { computedAt: new Date().toISOString(), profile }).catch(() => { });
        set(profile ? { status: 'ok', profile } : { status: cached?.profile ? 'ok' : 'unavailable', profile: cached?.profile || null });
      } catch { set({ status: cached?.profile ? 'ok' : 'error', profile: cached?.profile || null }); }
    })();
    return () => { alive = false; };
  }, []);
  return state;
}
