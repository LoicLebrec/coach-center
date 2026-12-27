import { useEffect, useMemo, useState } from 'react';
import persistence from './persistence';
import { seasonPlan, isAuto, localDayKey } from './dailyPlan';
import { loadAvailability } from './availability';
import { useResponderProfile } from './useResponderProfile';

/** The automatic season for a view. undefined while loading, null when the athlete steers by hand. */
export function useSeasonPlan({ activities, wellness, events, plannedEvents, recentCurve, yearCurve }, weeks = 11) {
  const today = localDayKey();
  const [season, setSeason] = useState(null);
  const [availability, setAvail] = useState({});
  const [checkin, setCheckin] = useState(undefined);
  const responder = useResponderProfile();
  const traits = season?.useResponder !== false && responder.profile?.ready ? responder.profile.traits : null;
  useEffect(() => {
    let alive = true;
    persistence.getPref('season-config', null).catch(() => null).then(c => { if (alive) setSeason(c || {}); });
    // The same answers as in Aujourd’hui, so both screens say the same about the next race.
    persistence.getPref(`checkin-${today}`, null).catch(() => null).then(c => { if (alive && c) setCheckin(c); });
    loadAvailability().then(a => { if (alive) setAvail(a); });
    return () => { alive = false; };
  }, [today]);
  const setShock = (shock) => {
    const next = { ...season, shock }; setSeason(next);
    persistence.savePref('season-config', next).catch(() => { });
  };
  /** go: 'run' | 'skip' | null (the app decides again). */
  const answerRace = (day, go) => {
    const raceAnswers = { ...(season?.raceAnswers || {}) }; if (go) raceAnswers[day] = go; else delete raceAnswers[day];
    const next = { ...season, raceAnswers }; setSeason(next);
    persistence.savePref('season-config', next).catch(() => { });
  };
  const plan = useMemo(() => {
    if (!season) return undefined;
    return isAuto(season) ? seasonPlan({ activities, wellness, events, plannedEvents, availability, recentCurve, yearCurve, responder: traits, season, checkin, today, weeks }) : null;
  }, [season, activities, wellness, events, plannedEvents, availability, recentCurve, yearCurve, traits, checkin, today, weeks]);
  return { plan, responder, shock: season?.shock === true, setShock, answerRace };
}
