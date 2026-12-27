import { loadTraining } from './loadTraining';
import { intervalsService } from './intervals';
import { backendService } from './backend-api';

const R = { oldest: '2026-09-01', newest: '2026-12-27', until: '2027-06-01' };
const ok = { wellness: [{ id: 'x' }], activities: [], events: [], athlete: {}, coachEvents: [] };
beforeEach(() => {
  jest.restoreAllMocks();
  jest.spyOn(intervalsService, 'isConfigured').mockReturnValue(true);
  jest.spyOn(backendService, 'isAuthenticated').mockReturnValue(true);
  jest.spyOn(backendService, 'getCoachEvents').mockResolvedValue([]);
  ['getActivities', 'getEvents', 'getPowerCurves'].forEach(m => jest.spyOn(intervalsService, m).mockResolvedValue([]));
  jest.spyOn(intervalsService, 'getAthlete').mockResolvedValue({});
  jest.spyOn(intervalsService, 'getPowerCurve').mockRejectedValue(new Error('slow'));
});
test('direct answer is used, a missing power curve does not matter', async () => {
  jest.spyOn(intervalsService, 'getWellness').mockResolvedValue([{ id: 'd' }]);
  expect((await loadTraining(R)).wellness[0].id).toBe('d');
});
test('a refused or silent Intervals.icu falls back to the server', async () => {
  const server = jest.spyOn(backendService, 'getTrainingData').mockResolvedValue(ok);
  jest.spyOn(intervalsService, 'getWellness').mockRejectedValue(new Error('401'));
  expect((await loadTraining(R)).wellness[0].id).toBe('x');
  intervalsService.getWellness.mockReturnValue(new Promise(() => {}));
  expect((await loadTraining(R, { wait: 20 })).wellness[0].id).toBe('x');
  intervalsService.isConfigured.mockReturnValue(false);
  await loadTraining(R); expect(server).toHaveBeenCalledTimes(3);
});
test('when both fail it says why instead of returning nothing', async () => {
  jest.spyOn(intervalsService, 'getWellness').mockRejectedValue(new Error('401'));
  jest.spyOn(backendService, 'getTrainingData').mockRejectedValue(new Error('panne'));
  await expect(loadTraining(R)).rejects.toThrow('401 · panne');
});
