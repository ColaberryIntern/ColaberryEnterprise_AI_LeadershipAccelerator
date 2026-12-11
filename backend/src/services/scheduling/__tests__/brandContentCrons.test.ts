jest.mock('node-cron', () => ({ __esModule: true, default: { schedule: jest.fn() } }));
jest.mock('../../cronInstrumentation', () => ({ instrumentCronJob: jest.fn((_n: string, fn: () => Promise<void>) => fn()) }));
jest.mock('../../brandContent/linkedInHealthJob', () => ({
  runBrandLinkedInHealth: jest.fn().mockResolvedValue([]),
  defaultHealthDeps: jest.fn(() => ({ marker: 'deps' })),
}));

import fs from 'fs';
import path from 'path';
import cron from 'node-cron';
import { instrumentCronJob } from '../../cronInstrumentation';
import { runBrandLinkedInHealth } from '../../brandContent/linkedInHealthJob';
import { BRAND_CONTENT_ENTRIES } from '../../agentRegistry/brandContentAgents';
import { registerBrandContentCrons, BRAND_LINKEDIN_HEALTH_AGENT, BRAND_LINKEDIN_HEALTH_SCHEDULE } from '../brandContentCrons';

/** BE1.5: the LinkedIn health cron exists only while the engine's flag is on, fires 8:05 AM Central, and is pausable. */

const ON = { BRAND_CONTENT_ENGINE_ENABLED: 'true' } as NodeJS.ProcessEnv;
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };

beforeEach(() => { (cron.schedule as jest.Mock).mockClear(); (runBrandLinkedInHealth as jest.Mock).mockClear(); });

it('flag off: nothing is scheduled and one disabled line (surface crons) is logged', () => {
  const spy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  expect(registerBrandContentCrons({} as NodeJS.ProcessEnv)).toBe(false);
  expect(registerBrandContentCrons({ BRAND_CONTENT_ENGINE_ENABLED: 'false' } as NodeJS.ProcessEnv)).toBe(false);
  expect(cron.schedule).not.toHaveBeenCalled();
  expect(spy).toHaveBeenCalledTimes(2);
  expect(JSON.parse(spy.mock.calls[0][0])).toMatchObject({ event: 'brand_content_engine', outcome: 'disabled', context: { surface: 'crons' } });
  spy.mockRestore();
});

it('flag on: daily 8:05 AM Central, and a tick runs the health job under its registry name', async () => {
  expect(registerBrandContentCrons(ON)).toBe(true);
  expect(cron.schedule).toHaveBeenCalledTimes(1);
  const [expr, fn, opts] = (cron.schedule as jest.Mock).mock.calls[0];
  expect(expr).toBe('5 8 * * *');
  expect(expr).toBe(BRAND_LINKEDIN_HEALTH_SCHEDULE);
  expect(opts).toEqual({ timezone: 'America/Chicago' });
  fn();
  await settle();
  expect(instrumentCronJob).toHaveBeenCalledWith(BRAND_LINKEDIN_HEALTH_AGENT, expect.any(Function));
  expect(runBrandLinkedInHealth).toHaveBeenCalledWith({ marker: 'deps' });
});

it('a failing run is logged with an error class, not thrown out of the tick', async () => {
  (instrumentCronJob as jest.Mock).mockImplementationOnce(() => Promise.reject(Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' })));
  const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  registerBrandContentCrons(ON);
  const [, fn] = (cron.schedule as jest.Mock).mock.calls[0];
  expect(() => fn()).not.toThrow();
  await settle();
  expect(JSON.parse(spy.mock.calls[0][0])).toMatchObject({ event: 'brand_linkedin_health_cron_failed', outcome: 'failure', error_class: 'SequelizeConnectionError' });
  spy.mockRestore();
});

it('the registry row names the same agent and the byte-identical schedule', () => {
  expect(BRAND_CONTENT_ENTRIES).toHaveLength(1);
  expect(BRAND_CONTENT_ENTRIES[0]).toMatchObject({ agent_name: BRAND_LINKEDIN_HEALTH_AGENT, trigger_type: 'cron', schedule: BRAND_LINKEDIN_HEALTH_SCHEDULE });
});

it('the scheduler registers it with one void import as the LAST line of start, and the seed spreads the row', () => {
  const src = (f: string) => fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8').replace(/\r\n/g, '\n');
  expect(src('schedulerService.ts')).toContain(
    "  void import('./scheduling/marketplaceContentPurgeCrons').then((m) => m.registerMarketplaceContentPurgeCrons());\n"
    + "  void import('./scheduling/brandContentCrons').then((m) => m.registerBrandContentCrons()); // BE1.5: Brand Content Engine (only while its flag is on)\n}",
  );
  expect(src('agentRegistrySeed.ts')).toContain('...BRAND_CONTENT_ENTRIES,');
});
