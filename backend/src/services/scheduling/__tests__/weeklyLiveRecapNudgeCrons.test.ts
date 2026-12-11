jest.mock('node-cron', () => ({ __esModule: true, default: { schedule: jest.fn() } }));
jest.mock('../../cronInstrumentation', () => ({ instrumentCronJob: jest.fn((_n: string, fn: () => Promise<void>) => fn()) }));
jest.mock('../../weeklyLive/recap/recapNudgeJob', () => ({ runRecapNudge: jest.fn().mockResolvedValue({ ran: false }) }));

import fs from 'fs';
import path from 'path';
import cron from 'node-cron';
import { instrumentCronJob } from '../../cronInstrumentation';
import { runRecapNudge } from '../../weeklyLive/recap/recapNudgeJob';
import { WEEKLY_LIVE_RECAP_NUDGE_ENTRIES } from '../../agentRegistry/weeklyLiveRecapNudgeAgents';
import { registerWeeklyLiveRecapNudgeCrons, WEEKLY_LIVE_RECAP_NUDGE_AGENT, WEEKLY_LIVE_RECAP_NUDGE_SCHEDULE } from '../weeklyLiveRecapNudgeCrons';

/** WL1.4: the daily recap nudge fires at 8 AM Central, reports under its registry name, and is wired into the scheduler. */
it('schedules 0 8 * * * in Central time and runs the nudge under its registry name', async () => {
  registerWeeklyLiveRecapNudgeCrons();
  const [expr, fn, opts] = (cron.schedule as jest.Mock).mock.calls[0];
  expect(expr).toBe(WEEKLY_LIVE_RECAP_NUDGE_SCHEDULE);
  expect(opts).toEqual({ timezone: 'America/Chicago' });
  fn();
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); // the job is imported lazily inside the tick
  expect(instrumentCronJob).toHaveBeenCalledWith(WEEKLY_LIVE_RECAP_NUDGE_AGENT, expect.any(Function));
  expect(runRecapNudge).toHaveBeenCalledTimes(1);
});

// Ali chose the morning over an evening slot on 2026-12-10, knowing it puts the first chase about
// 13 hours after an evening class rather than a full 24: this is a backlog to clear at the start of
// the day. Pinned so the hour cannot drift back without someone deciding to.
it('fires at the start of the working day, not the evening', () => {
  const [minute, hour] = WEEKLY_LIVE_RECAP_NUDGE_SCHEDULE.split(' ');
  expect(minute).toBe('0');
  expect(Number(hour)).toBe(8);
});

it('the registry row names the same agent and the byte-identical schedule', () => {
  expect(WEEKLY_LIVE_RECAP_NUDGE_ENTRIES).toHaveLength(1);
  expect(WEEKLY_LIVE_RECAP_NUDGE_ENTRIES[0]).toMatchObject({
    agent_name: WEEKLY_LIVE_RECAP_NUDGE_AGENT, trigger_type: 'cron', schedule: WEEKLY_LIVE_RECAP_NUDGE_SCHEDULE,
  });
});

it('the registry row points at the job that actually runs, and names its kill switch', () => {
  expect(WEEKLY_LIVE_RECAP_NUDGE_ENTRIES[0].source_file).toBe('backend/src/services/weeklyLive/recap/recapNudgeJob.ts');
  expect(WEEKLY_LIVE_RECAP_NUDGE_ENTRIES[0].description).toContain('WEEKLY_LIVE_RECAP_NUDGE_ENABLED');
});

it('the scheduler imports and calls the registration, and the seed spreads the row', () => {
  const src = (f: string) => fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8');
  expect(src('schedulerService.ts')).toContain("import { registerWeeklyLiveRecapNudgeCrons } from './scheduling/weeklyLiveRecapNudgeCrons';");
  expect(src('schedulerService.ts')).toMatch(/^\s+registerWeeklyLiveRecapNudgeCrons\(\);$/m);
  expect(src('agentRegistrySeed.ts')).toContain('...WEEKLY_LIVE_RECAP_NUDGE_ENTRIES,');
});

it('the nudge table ships with the rest of the recap schema, so a deploy creates it', () => {
  const ddl = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'db', 'ensureWeeklyLiveRecapSchema.ts'), 'utf8');
  expect(ddl).toContain('CREATE TABLE IF NOT EXISTS weekly_live_recap_nudges');
  expect(ddl).toContain('PRIMARY KEY (session_id, nudge_date)');
});
