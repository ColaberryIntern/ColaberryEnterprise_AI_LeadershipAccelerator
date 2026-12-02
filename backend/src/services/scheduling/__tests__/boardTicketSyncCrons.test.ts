const m = {
  schedule: jest.fn(),
  instrument: jest.fn(),
  sweep: jest.fn(),
};
jest.mock('node-cron', () => ({ __esModule: true, default: { schedule: (...a: unknown[]) => m.schedule(...a) } }));
jest.mock('../../cronInstrumentation', () => ({ instrumentCronJob: (...a: unknown[]) => m.instrument(...a) }));
jest.mock('../../board/ticketSync', () => ({ runTicketSync: (...a: unknown[]) => m.sweep(...a) }));

import * as fs from 'fs';
import * as path from 'path';
import { registerBoardTicketSyncCrons, BOARD_TICKET_SYNC_AGENT, BOARD_TICKET_SYNC_SCHEDULE } from '../boardTicketSyncCrons';

/**
 * The board ticket sync job's registration (CC-20261201-4x3a, T008). Same three-way pin as the plan-to-repo sweep's test:
 * the cron expression, the ai_agents row and the generated timer scan must agree, or the job runs watched by nobody.
 */

const ROOT = path.join(__dirname, '..', '..', '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const crons = read('services/scheduling/boardTicketSyncCrons.ts');
const scheduler = read('services/schedulerService.ts');
const registry = read('services/agentRegistry/boardTicketSyncAgents.ts');
const seed = read('services/agentRegistrySeed.ts');
const timerScan = read('data/platformOperations/timerScan.ts');

const AGENT = 'BoardTicketSync';
const SCHEDULE = '7,22,37,52 * * * *';

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
  m.instrument.mockImplementation(async (_name: string, body: () => Promise<void>) => body());
  m.sweep.mockResolvedValue({ tickets: 0, posted: 0, skipped: 0, failed: 0 });
});

describe('registration', () => {
  it('registers exactly one cron, on the published schedule', () => {
    registerBoardTicketSyncCrons();
    expect(m.schedule).toHaveBeenCalledTimes(1);
    expect(m.schedule.mock.calls[0][0]).toBe(SCHEDULE);
  });

  it('runs the sync through instrumentCronJob, under the registry name', async () => {
    registerBoardTicketSyncCrons();
    await m.schedule.mock.calls[0][1]();
    expect(m.instrument).toHaveBeenCalledTimes(1);
    expect(m.instrument.mock.calls[0][0]).toBe(AGENT);
    expect(m.sweep).toHaveBeenCalledTimes(1);
  });

  it('swallows a failing sync so one bad run cannot take the scheduler down', async () => {
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    m.instrument.mockRejectedValue(new Error('boom'));
    registerBoardTicketSyncCrons();
    await expect(Promise.resolve(m.schedule.mock.calls[0][1]())).resolves.not.toThrow();
    await new Promise((r) => setImmediate(r));
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });

  it('exports its agent name and schedule as constants that match what it registers', () => {
    expect(BOARD_TICKET_SYNC_AGENT).toBe(AGENT);
    expect(BOARD_TICKET_SYNC_SCHEDULE).toBe(SCHEDULE);
  });
});

describe('the three records agree', () => {
  it('registers the schedule as a literal, so the timer scan can read it', () => {
    // scanTimers refuses to guess at a non-literal argument: pass a constant here and the
    // generated scan records `schedule: null`, which is how a timer goes unaccounted for.
    expect(crons).toContain(`cron.schedule('${SCHEDULE}'`);
    expect(crons).toContain(`instrumentCronJob('${AGENT}'`);
  });

  it('carries a registry row whose schedule is byte-identical to the cron expression', () => {
    expect(registry).toContain(`agent_name: '${AGENT}'`);
    expect(registry).toContain(`schedule: '${SCHEDULE}'`);
    expect(registry).toContain("trigger_type: 'cron'");
    expect(registry).toContain("agent_type: 'scheduled_processor'");
  });

  it('is spread into the registry seed, or the row would never be created', () => {
    expect(seed).toContain("import { BOARD_TICKET_SYNC_ENTRIES } from './agentRegistry/boardTicketSyncAgents';");
    expect(seed.split('...BOARD_TICKET_SYNC_ENTRIES,').length - 1).toBe(1);
  });

  it('appears in the generated timer scan with a schedule and a reporting name', () => {
    const line = timerScan
      .split('\n')
      .find((l) => l.includes('services/scheduling/boardTicketSyncCrons.ts'));
    expect(line).toBeDefined();
    expect(line).toContain(`schedule: "${SCHEDULE}"`);
    expect(line).toContain(`reportsAs: "${AGENT}"`);
  });

  it('the scheduler calls the module exactly once and names the agent nowhere itself', () => {
    expect(scheduler).toContain("import { registerBoardTicketSyncCrons } from './scheduling/boardTicketSyncCrons';");
    expect(scheduler.split('registerBoardTicketSyncCrons();').length - 1).toBe(1);
    expect(scheduler).not.toContain(`'${AGENT}'`); // quoted: the function name contains the agent name
  });
});
