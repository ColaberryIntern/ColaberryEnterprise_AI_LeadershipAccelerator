jest.mock('node-cron', () => ({ __esModule: true, default: { schedule: jest.fn() } }));
jest.mock('../../cronInstrumentation', () => ({ instrumentCronJob: jest.fn((_n: string, fn: () => Promise<void>) => fn()) }));
jest.mock('../../enterpriseIntake/intakeProgressPoster', () => ({ runIntakeProgress: jest.fn().mockResolvedValue({ intakes: 0, posted: 0 }) }));
jest.mock('../../enterpriseIntake/intakeProgressStore', () => ({ defaultIntakeProgressDeps: jest.fn(() => ({ marker: 'deps' })) }));

import fs from 'fs';
import path from 'path';
import cron from 'node-cron';
import { instrumentCronJob } from '../../cronInstrumentation';
import { runIntakeProgress } from '../../enterpriseIntake/intakeProgressPoster';
import { INTAKE_PROGRESS_ENTRIES } from '../../agentRegistry/intakeProgressAgents';
import { GOV_PROGRESS_SCHEDULE } from '../govProgressCrons';
import { registerIntakeProgressCrons, INTAKE_PROGRESS_AGENT, INTAKE_PROGRESS_SCHEDULE } from '../intakeProgressCrons';

/** EI4b: the E-Intake progress poster fires every quarter hour (clear of GovProgressPoster and BoardTicketSync), reports
 * under its registry name (so Admin > Agents can pause it with no deploy), and is wired into the scheduler exactly once. */
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };

beforeEach(() => { (cron.schedule as jest.Mock).mockClear(); (runIntakeProgress as jest.Mock).mockClear(); });

it('schedules at :04, :19, :34, :49 Central and runs the poster under its registry name', async () => {
  registerIntakeProgressCrons();
  expect(cron.schedule).toHaveBeenCalledTimes(1);
  const [expr, fn, opts] = (cron.schedule as jest.Mock).mock.calls[0];
  expect(expr).toBe('4,19,34,49 * * * *');
  expect(expr).toBe(INTAKE_PROGRESS_SCHEDULE);
  expect(opts).toEqual({ timezone: 'America/Chicago' });
  fn();
  await flush();
  expect(instrumentCronJob).toHaveBeenCalledWith('IntakeProgressPoster', expect.any(Function));
  expect(INTAKE_PROGRESS_AGENT).toBe('IntakeProgressPoster');
  expect(runIntakeProgress).toHaveBeenCalledTimes(1);
  expect(runIntakeProgress).toHaveBeenCalledWith({ marker: 'deps' });
});

it('never fires in the same minute as GovProgressPoster or BoardTicketSync (:07, :22, :37, :52)', () => {
  const mins = (e: string) => e.split(' ')[0].split(',').map(Number);
  const ours = mins(INTAKE_PROGRESS_SCHEDULE);
  for (const m of [...mins(GOV_PROGRESS_SCHEDULE), 7, 22, 37, 52]) expect(ours).not.toContain(m);
});

it('a failing run is logged with an error class, not thrown out of the tick', async () => {
  (instrumentCronJob as jest.Mock).mockImplementationOnce(() => Promise.reject(Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' })));
  const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  registerIntakeProgressCrons();
  const [, fn] = (cron.schedule as jest.Mock).mock.calls[0];
  expect(() => fn()).not.toThrow();
  await flush();
  expect(JSON.parse(spy.mock.calls[0][0])).toMatchObject({ event: 'intake_progress_cron_failed', outcome: 'failure', error_class: 'SequelizeConnectionError' });
  spy.mockRestore();
});

it('the registry row names the same agent and the byte-identical schedule', () => {
  expect(INTAKE_PROGRESS_ENTRIES).toHaveLength(1);
  expect(INTAKE_PROGRESS_ENTRIES[0]).toMatchObject({ agent_name: INTAKE_PROGRESS_AGENT, trigger_type: 'cron', schedule: INTAKE_PROGRESS_SCHEDULE });
});

it('the scheduler registers it once, in the last block of start, and the seed spreads the row once', () => {
  const src = (f: string) => fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8').replace(/\r\n/g, '\n');
  const sched = src('schedulerService.ts');
  const line = "  void import('./scheduling/intakeProgressCrons').then((m) => m.registerIntakeProgressCrons());";
  expect(sched.split(line).length - 1).toBe(1);
  const tail = sched.slice(sched.indexOf('// Last on purpose'));
  expect(tail.indexOf(line)).toBeGreaterThan(0);
  expect(tail.indexOf(line)).toBeLessThan(tail.indexOf('\n}'));
  const seed = src('agentRegistrySeed.ts');
  expect(seed.split('...INTAKE_PROGRESS_ENTRIES,').length - 1).toBe(1);
});
