/**
 * Training data from Intervals.icu: straight from the browser first, through our server when that
 * fails, is slow, or when this device has no key. Throws when neither works: an empty answer must
 * never pass for "no training", since the session of the day is computed from it.
 */
import { intervalsService } from './intervals';
import { backendService } from './backend-api';
import { restoreEvents } from './dailyPlan';
import { curveRanges } from './powerReading';

export const within = (promise, ms, what) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error(`${what} ne répond pas`)), ms);
  Promise.resolve(promise).then(resolve, reject).finally(() => clearTimeout(t));
});
const soft = (p) => p.catch(() => null);

async function direct({ oldest, newest, until }) {
  const signedIn = backendService.isAuthenticated();
  const [wellness, activities, athlete, events, powerCurve, recentCurve, yearCurve, coachEvents] = await Promise.all([
    intervalsService.getWellness(oldest, newest),
    intervalsService.getActivities(oldest, newest),
    intervalsService.getAthlete(),
    intervalsService.getEvents(oldest, until),
    soft(within(intervalsService.getPowerCurve('Ride'), 8000, 'La courbe de puissance')),
    soft(within(intervalsService.getPowerCurves(['42d']), 8000, 'La courbe de puissance')),
    soft(within(intervalsService.getPowerCurves(curveRanges(newest)), 8000, 'La courbe de puissance')),
    signedIn ? backendService.getCoachEvents() : [],
  ]);
  return { wellness, activities, athlete, events, powerCurve, recentCurve, yearCurve, coachEvents };
}

export async function loadTraining(range, { wait = 12000 } = {}) {
  const errors = [];
  const tries = [
    intervalsService.isConfigured() && (() => within(direct(range), wait, 'Intervals.icu')),
    backendService.isAuthenticated() && (() => within(backendService.getTrainingData(range.oldest, range.newest, range.until), 40000, 'Le serveur')),
  ].filter(Boolean);
  for (const go of tries) {
    try {
      const d = await go();
      if (!Array.isArray(d?.wellness) || !Array.isArray(d?.activities)) throw new Error('Réponse illisible');
      return { ...d, events: restoreEvents(d.events || [], d.coachEvents || []) };
    } catch (err) { errors.push(err.message); }
  }
  throw new Error(errors.join(' · ') || 'Intervals.icu n’est pas connecté');
}
