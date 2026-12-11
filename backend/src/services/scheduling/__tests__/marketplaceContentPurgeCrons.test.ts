jest.mock('node-cron', () => ({ __esModule: true, default: { schedule: jest.fn() } }));
jest.mock('../../cronInstrumentation', () => ({ instrumentCronJob: jest.fn((_n: string, fn: () => Promise<void>) => fn()) }));
jest.mock('../../marketplace/contentRetention', () => ({ purgeExpiredContent: jest.fn().mockResolvedValue({ purged: 0, expired: 0, failed: [] }) }));

import fs from 'fs';
import path from 'path';
import cron from 'node-cron';
import { instrumentCronJob } from '../../cronInstrumentation';
import { purgeExpiredContent } from '../../marketplace/contentRetention';
import { MARKETPLACE_CONTENT_PURGE_ENTRIES } from '../../agentRegistry/marketplaceContentPurgeAgents';
import { registerMarketplaceContentPurgeCrons, MARKETPLACE_CONTENT_PURGE_AGENT, MARKETPLACE_CONTENT_PURGE_SCHEDULE } from '../marketplaceContentPurgeCrons';

/** MK1.4: the job-text purge fires hourly, reports under its registry name (pausable), and is wired into the scheduler last. */
it('schedules hourly at minute 17 and runs the purge under its registry name', async () => {
  registerMarketplaceContentPurgeCrons();
  const [expr, fn] = (cron.schedule as jest.Mock).mock.calls[0];
  expect(expr).toBe('17 * * * *');
  expect(expr).toBe(MARKETPLACE_CONTENT_PURGE_SCHEDULE);
  fn();
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); // the job is imported lazily inside the tick
  expect(instrumentCronJob).toHaveBeenCalledWith(MARKETPLACE_CONTENT_PURGE_AGENT, expect.any(Function));
  expect(purgeExpiredContent).toHaveBeenCalledTimes(1);
});

it('a failing run is logged with an error class, not thrown out of the tick', async () => {
  (cron.schedule as jest.Mock).mockClear();
  (instrumentCronJob as jest.Mock).mockImplementationOnce(() => Promise.reject(Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' })));
  const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  registerMarketplaceContentPurgeCrons();
  const [, fn] = (cron.schedule as jest.Mock).mock.calls[0];
  expect(() => fn()).not.toThrow();
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  expect(JSON.parse(spy.mock.calls[0][0])).toMatchObject({ outcome: 'failure', error_class: 'SequelizeConnectionError' });
  spy.mockRestore();
});

it('the registry row names the same agent and the byte-identical schedule', () => {
  expect(MARKETPLACE_CONTENT_PURGE_ENTRIES).toHaveLength(1);
  expect(MARKETPLACE_CONTENT_PURGE_ENTRIES[0]).toMatchObject({ agent_name: MARKETPLACE_CONTENT_PURGE_AGENT, trigger_type: 'cron', schedule: MARKETPLACE_CONTENT_PURGE_SCHEDULE });
});

it('the scheduler registers it with one void import right after the PaySimple line (it was the last line until BE1.5 appended after it), and the seed spreads the row', () => {
  const src = (f: string) => fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8').replace(/\r\n/g, '\n');
  const sched = src('schedulerService.ts');
  expect(sched).toContain("  void import('./scheduling/paysimpleChargeLedgerSchedule').then((m) => m.registerPaysimpleChargeLedgerSync());\n"
    + "  void import('./scheduling/marketplaceContentPurgeCrons').then((m) => m.registerMarketplaceContentPurgeCrons());\n");
  expect(src('agentRegistrySeed.ts')).toContain('...MARKETPLACE_CONTENT_PURGE_ENTRIES,');
});
