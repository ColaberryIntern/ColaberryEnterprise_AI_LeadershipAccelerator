jest.mock('node-cron', () => ({ __esModule: true, default: { schedule: jest.fn() } }));
jest.mock('../../cronInstrumentation', () => ({ instrumentCronJob: jest.fn((_n: string, fn: () => Promise<void>) => fn()) }));
jest.mock('../../board/govProgressPoster', () => ({ runGovProgress: jest.fn().mockResolvedValue({ projects: 0, posted: 0 }) }));
jest.mock('../../board/govProgressStore', () => ({ defaultProgressDeps: jest.fn(() => ({ marker: 'deps' })) }));

import fs from 'fs';
import path from 'path';
import cron from 'node-cron';
import { instrumentCronJob } from '../../cronInstrumentation';
import { runGovProgress } from '../../board/govProgressPoster';
import { GOV_PROGRESS_ENTRIES } from '../../agentRegistry/govProgressAgents';
import { registerGovProgressCrons, GOV_PROGRESS_AGENT, GOV_PROGRESS_SCHEDULE } from '../govProgressCrons';

/** GP4: the gov progress poster fires every quarter hour (offset from BoardTicketSync), reports under its registry name
 * (so Admin > Agents can pause it with no deploy), and is wired into the scheduler exactly once. */
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };

beforeEach(() => { (cron.schedule as jest.Mock).mockClear(); (runGovProgress as jest.Mock).mockClear(); });

it('schedules at :03, :18, :33, :48 Central and runs the poster under its registry name', async () => {
  registerGovProgressCrons();
  expect(cron.schedule).toHaveBeenCalledTimes(1);
  const [expr, fn, opts] = (cron.schedule as jest.Mock).mock.calls[0];
  expect(expr).toBe('3,18,33,48 * * * *');
  expect(expr).toBe(GOV_PROGRESS_SCHEDULE);
  expect(opts).toEqual({ timezone: 'America/Chicago' });
  fn();
  await flush();
  expect(instrumentCronJob).toHaveBeenCalledWith('GovProgressPoster', expect.any(Function));
  expect(GOV_PROGRESS_AGENT).toBe('GovProgressPoster');
  expect(runGovProgress).toHaveBeenCalledTimes(1);
  expect(runGovProgress).toHaveBeenCalledWith({ marker: 'deps' });
});

it('never collides with BoardTicketSync (:07, :22, :37, :52)', () => {
  const mins = GOV_PROGRESS_SCHEDULE.split(' ')[0].split(',').map(Number);
  for (const m of [7, 22, 37, 52]) expect(mins).not.toContain(m);
});

it('a failing run is logged with an error class, not thrown out of the tick', async () => {
  (instrumentCronJob as jest.Mock).mockImplementationOnce(() => Promise.reject(Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' })));
  const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  registerGovProgressCrons();
  const [, fn] = (cron.schedule as jest.Mock).mock.calls[0];
  expect(() => fn()).not.toThrow();
  await flush();
  expect(JSON.parse(spy.mock.calls[0][0])).toMatchObject({ event: 'gov_progress_cron_failed', outcome: 'failure', error_class: 'SequelizeConnectionError' });
  spy.mockRestore();
});

it('the registry row names the same agent and the byte-identical schedule', () => {
  expect(GOV_PROGRESS_ENTRIES).toHaveLength(1);
  expect(GOV_PROGRESS_ENTRIES[0]).toMatchObject({ agent_name: GOV_PROGRESS_AGENT, trigger_type: 'cron', schedule: GOV_PROGRESS_SCHEDULE });
});

it('the scheduler registers it once, in the last block of start, and the seed spreads the row once', () => {
  const src = (f: string) => fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8').replace(/\r\n/g, '\n');
  const sched = src('schedulerService.ts');
  const line = "  void import('./scheduling/govProgressCrons').then((m) => m.registerGovProgressCrons());";
  expect(sched.split(line).length - 1).toBe(1);
  const tail = sched.slice(sched.indexOf('// Last on purpose'));
  expect(tail.indexOf(line)).toBeGreaterThan(0);
  expect(tail.indexOf(line)).toBeLessThan(tail.indexOf('\n}'));
  const seed = src('agentRegistrySeed.ts');
  expect(seed.split('...GOV_PROGRESS_ENTRIES,').length - 1).toBe(1);
});
