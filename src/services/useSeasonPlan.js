import { useEffect, useMemo, useState } from 'react';
import persistence from './persistence';
import { seasonPlan, isAuto, localDayKey } from './dailyPlan';
import { loadAvailability } from './availability';

/** The automatic season for a view. undefined while loading, null when the athlete steers by hand. */
export function useSeasonPlan({ activities, wellness, events, plannedEvents, recentCurve, yearCurve }, weeks = 11) {
  const today = localDayKey();
  const [season, setSeason] = useState(null);
  const [availability, setAvail] = useState({});
  useEffect(() => {
    let alive = true;
    persistence.getPref('season-config', null).catch(() => null).then(c => { if (alive) setSeason(c || {}); });
    loadAvailability().then(a => { if (alive) setAvail(a); });
    return () => { alive = false; };
  }, []);
  return useMemo(() => {
    if (!season) return undefined;
    return isAuto(season) ? seasonPlan({ activities, wellness, events, plannedEvents, availability, recentCurve, yearCurve, today, weeks }) : null;
  }, [season, activities, wellness, events, plannedEvents, availability, recentCurve, yearCurve, today, weeks]);
}
