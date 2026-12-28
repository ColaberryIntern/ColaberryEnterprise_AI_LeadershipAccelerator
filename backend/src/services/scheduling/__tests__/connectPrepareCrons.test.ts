jest.mock('node-cron', () => ({ __esModule: true, default: { schedule: jest.fn() } }));
jest.mock('../../cronInstrumentation', () => ({ instrumentCronJob: jest.fn((_n: string, fn: () => Promise<void>) => fn()) }));
jest.mock('../../synapseConnect/connectPrepareWorker', () => ({ runPrepareTick: jest.fn().mockResolvedValue({ claimed: 0 }) }));

import fs from 'fs';
import path from 'path';
import cron from 'node-cron';
import { instrumentCronJob } from '../../cronInstrumentation';
import { runPrepareTick } from '../../synapseConnect/connectPrepareWorker';
import { SYNAPSE_CONNECT_ENTRIES } from '../../agentRegistry/synapseConnectAgents';
import { CONNECT_PREPARE_AGENT, CONNECT_PREPARE_SCHEDULE, registerConnectPrepareCrons } from '../connectPrepareCrons';

/** SC6.2a: the Prepare worker fires every minute while Synapse Connect is on, reports under its registry name, and is wired in last. */
const ON = { ENABLE_SYNAPSE_CONNECT: 'true' } as NodeJS.ProcessEnv;
let logSpy: jest.SpyInstance;
beforeEach(() => { (cron.schedule as jest.Mock).mockClear(); logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined); });
afterEach(() => { logSpy.mockRestore(); });

it('schedules every minute in Central time and runs one tick under its registry name', async () => {
  expect(registerConnectPrepareCrons(ON)).toBe(true);
  const [expr, fn, opts] = (cron.schedule as jest.Mock).mock.calls[0];
  expect(expr).toBe('* * * * *');
  expect(expr).toBe(CONNECT_PREPARE_SCHEDULE);
  expect(opts).toEqual({ timezone: 'America/Chicago' });
  fn();
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  expect(instrumentCronJob).toHaveBeenCalledWith(CONNECT_PREPARE_AGENT, expect.any(Function));
  expect(runPrepareTick).toHaveBeenCalledTimes(1);
});

it('is not scheduled while Synapse Connect is off, and says so once', () => {
  expect(registerConnectPrepareCrons({} as NodeJS.ProcessEnv)).toBe(false);
  expect(registerConnectPrepareCrons({ ENABLE_SYNAPSE_CONNECT: 'false' } as NodeJS.ProcessEnv)).toBe(false);
  expect(cron.schedule).not.toHaveBeenCalled();
  expect(JSON.parse(logSpy.mock.calls[0][0])).toMatchObject({ event: 'synapse_connect_prepare_cron_disabled' });
});

it('a failing tick is logged with an error class, not thrown out of the timer', async () => {
  (instrumentCronJob as jest.Mock).mockImplementationOnce(() => Promise.reject(Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' })));
  const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  registerConnectPrepareCrons(ON);
  const [, fn] = (cron.schedule as jest.Mock).mock.calls[0];
  expect(() => fn()).not.toThrow();
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  expect(JSON.parse(spy.mock.calls[0][0])).toMatchObject({ event: 'synapse_connect_prepare_cron_failed', outcome: 'failure', error_class: 'SequelizeConnectionError' });
  spy.mockRestore();
});

it('the registry row names the same agent and the byte-identical schedule', () => {
  expect(SYNAPSE_CONNECT_ENTRIES).toHaveLength(1);
  expect(SYNAPSE_CONNECT_ENTRIES[0]).toMatchObject({ agent_name: CONNECT_PREPARE_AGENT, trigger_type: 'cron', schedule: CONNECT_PREPARE_SCHEDULE, agent_type: 'scheduled_processor' });
});

it('the scheduler registers it with one void import in the last block, and the seed spreads the row', () => {
  const src = (f: string) => fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8').replace(/\r\n/g, '\n');
  const sched = src('schedulerService.ts');
  const line = "  void import('./scheduling/connectPrepareCrons').then((m) => m.registerConnectPrepareCrons());";
  expect(sched.split(line)).toHaveLength(2);
  expect(sched.indexOf(line)).toBeGreaterThan(sched.indexOf('// Last on purpose'));
  expect(src('agentRegistrySeed.ts')).toContain('...SYNAPSE_CONNECT_ENTRIES,');
});
