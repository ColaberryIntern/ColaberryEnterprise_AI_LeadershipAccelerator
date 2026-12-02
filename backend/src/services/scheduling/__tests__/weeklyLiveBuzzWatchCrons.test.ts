jest.mock('node-cron', () => ({ __esModule: true, default: { schedule: jest.fn() } }));
jest.mock('../../cronInstrumentation', () => ({ instrumentCronJob: jest.fn((_n: string, fn: () => Promise<void>) => fn()) }));
jest.mock('../../weeklyLive/buzzWatch/buzzWatchJob', () => ({ runBuzzWatch: jest.fn().mockResolvedValue({ ran: false }) }));

import fs from 'fs';
import path from 'path';
import cron from 'node-cron';
import { instrumentCronJob } from '../../cronInstrumentation';
import { runBuzzWatch } from '../../weeklyLive/buzzWatch/buzzWatchJob';
import { WEEKLY_LIVE_BUZZ_WATCH_ENTRIES } from '../../agentRegistry/weeklyLiveBuzzWatchAgents';
import { registerWeeklyLiveBuzzWatchCrons, WEEKLY_LIVE_BUZZ_WATCH_AGENT, WEEKLY_LIVE_BUZZ_WATCH_SCHEDULE } from '../weeklyLiveBuzzWatchCrons';

/** WL9.2: the nightly buzz watch fires at 2 AM Central, reports under its registry name, and is wired into the scheduler. */
it('schedules 0 2 * * * in Central time and runs the buzz watch under its registry name', async () => {
  registerWeeklyLiveBuzzWatchCrons();
  const [expr, fn, opts] = (cron.schedule as jest.Mock).mock.calls[0];
  expect(expr).toBe(WEEKLY_LIVE_BUZZ_WATCH_SCHEDULE);
  expect(opts).toEqual({ timezone: 'America/Chicago' });
  fn();
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); // the job is imported lazily inside the tick
  expect(instrumentCronJob).toHaveBeenCalledWith(WEEKLY_LIVE_BUZZ_WATCH_AGENT, expect.any(Function));
  expect(runBuzzWatch).toHaveBeenCalledTimes(1);
});

it('the registry row names the same agent and the byte-identical schedule', () => {
  expect(WEEKLY_LIVE_BUZZ_WATCH_ENTRIES).toHaveLength(1);
  expect(WEEKLY_LIVE_BUZZ_WATCH_ENTRIES[0]).toMatchObject({ agent_name: WEEKLY_LIVE_BUZZ_WATCH_AGENT, trigger_type: 'cron', schedule: WEEKLY_LIVE_BUZZ_WATCH_SCHEDULE });
});

it('the scheduler imports and calls the registration, and the seed spreads the row', () => {
  const src = (f: string) => fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8');
  expect(src('schedulerService.ts')).toContain("import { registerWeeklyLiveBuzzWatchCrons } from './scheduling/weeklyLiveBuzzWatchCrons';");
  expect(src('schedulerService.ts')).toMatch(/^\s+registerWeeklyLiveBuzzWatchCrons\(\);$/m);
  expect(src('agentRegistrySeed.ts')).toContain('...WEEKLY_LIVE_BUZZ_WATCH_ENTRIES,');
});
