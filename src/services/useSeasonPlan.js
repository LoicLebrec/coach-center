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
  const responder = useResponderProfile();
  const traits = season?.useResponder !== false && responder.profile?.ready ? responder.profile.traits : null;
  useEffect(() => {
    let alive = true;
    persistence.getPref('season-config', null).catch(() => null).then(c => { if (alive) setSeason(c || {}); });
    loadAvailability().then(a => { if (alive) setAvail(a); });
    return () => { alive = false; };
  }, []);
  const setShock = (shock) => {
    const next = { ...season, shock }; setSeason(next);
    persistence.savePref('season-config', next).catch(() => { });
  };
  const plan = useMemo(() => {
    if (!season) return undefined;
    return isAuto(season) ? seasonPlan({ activities, wellness, events, plannedEvents, availability, recentCurve, yearCurve, responder: traits, season, today, weeks }) : null;
  }, [season, activities, wellness, events, plannedEvents, availability, recentCurve, yearCurve, traits, today, weeks]);
  return { plan, responder, shock: season?.shock !== false, setShock };
}
