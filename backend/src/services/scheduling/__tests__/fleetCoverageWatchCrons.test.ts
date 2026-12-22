jest.mock('node-cron', () => ({ __esModule: true, default: { schedule: jest.fn() } }));
jest.mock('../../cronInstrumentation', () => ({ instrumentCronJob: jest.fn((_n: string, fn: () => Promise<void>) => fn()) }));
jest.mock('../../platformOperations/coverageWatch/coverageWatchJob', () => ({
  runDailyCoverageSnapshot: jest.fn().mockResolvedValue({ written: true }),
  runWeeklyCoverageEmail: jest.fn().mockResolvedValue({ ran: true }),
}));

import fs from 'fs';
import path from 'path';
import cron from 'node-cron';
import { instrumentCronJob } from '../../cronInstrumentation';
import { runDailyCoverageSnapshot, runWeeklyCoverageEmail } from '../../platformOperations/coverageWatch/coverageWatchJob';
import { FLEET_COVERAGE_WATCH_ENTRIES } from '../../agentRegistry/fleetCoverageWatchAgents';
import {
  FLEET_COVERAGE_SNAPSHOT_AGENT, FLEET_COVERAGE_SNAPSHOT_SCHEDULE, FLEET_COVERAGE_WEEKLY_AGENT, FLEET_COVERAGE_WEEKLY_SCHEDULE,
  registerFleetCoverageWatchCrons,
} from '../fleetCoverageWatchCrons';

const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };

it('schedules the daily snapshot and the Monday email in Central time, each under its registry name', async () => {
  registerFleetCoverageWatchCrons();
  const calls = (cron.schedule as jest.Mock).mock.calls;
  expect(calls.map((c) => c[0])).toEqual([FLEET_COVERAGE_SNAPSHOT_SCHEDULE, FLEET_COVERAGE_WEEKLY_SCHEDULE]);
  for (const c of calls) expect(c[2]).toEqual({ timezone: 'America/Chicago' });

  calls[0][1](); await flush();
  expect(instrumentCronJob).toHaveBeenCalledWith(FLEET_COVERAGE_SNAPSHOT_AGENT, expect.any(Function));
  expect(runDailyCoverageSnapshot).toHaveBeenCalledTimes(1);

  calls[1][1](); await flush();
  expect(instrumentCronJob).toHaveBeenCalledWith(FLEET_COVERAGE_WEEKLY_AGENT, expect.any(Function));
  expect(runWeeklyCoverageEmail).toHaveBeenCalledTimes(1);
});

it('the registry rows name the same agents with byte-identical schedules', () => {
  expect(FLEET_COVERAGE_WATCH_ENTRIES.map((e) => [e.agent_name, e.trigger_type, e.schedule])).toEqual([
    [FLEET_COVERAGE_SNAPSHOT_AGENT, 'cron', FLEET_COVERAGE_SNAPSHOT_SCHEDULE],
    [FLEET_COVERAGE_WEEKLY_AGENT, 'cron', FLEET_COVERAGE_WEEKLY_SCHEDULE],
  ]);
});

it('the scheduler registers it with one void import at the end of start, and the seed spreads the rows', () => {
  const src = (f: string) => fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8');
  expect(src('schedulerService.ts')).toContain("void import('./scheduling/fleetCoverageWatchCrons').then((m) => m.registerFleetCoverageWatchCrons());");
  expect(src('agentRegistrySeed.ts')).toContain('...FLEET_COVERAGE_WATCH_ENTRIES,');
});
