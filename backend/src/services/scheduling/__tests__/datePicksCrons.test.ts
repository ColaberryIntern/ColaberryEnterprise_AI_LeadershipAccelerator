const schedule = jest.fn();
jest.mock('node-cron', () => ({ __esModule: true, default: { schedule: (...a: unknown[]) => schedule(...a) } }));
const instrument = jest.fn(async (_name: string, fn: () => Promise<void>) => fn());
jest.mock('../../cronInstrumentation', () => ({ instrumentCronJob: (n: string, f: () => Promise<void>) => instrument(n, f) }));
const run = jest.fn().mockResolvedValue({ week: '2027-01-04', outcome: 'sent to ali (5 options)' });
jest.mock('../../spark/datePicksService', () => ({ runWeeklyPicks: () => run() }));

import { registerDatePicksCrons, DATE_PICKS_SCHEDULE } from '../datePicksCrons';
import { SPARK_DATE_PICKS_ENTRIES } from '../../agentRegistry/sparkDatePicksAgents';

describe('datePicksCrons', () => {
  beforeEach(() => { schedule.mockClear(); run.mockClear(); instrument.mockClear(); });

  it('runs Monday 7:00 in Central time, matching the seed row', () => {
    registerDatePicksCrons();
    expect(schedule).toHaveBeenCalledWith('0 7 * * 1', expect.any(Function), { timezone: 'America/Chicago' });
    expect(SPARK_DATE_PICKS_ENTRIES[0].schedule).toBe(DATE_PICKS_SCHEDULE);
  });

  it('reports under SparkDatePicks and runs the weekly job once per tick, never overlapping', async () => {
    registerDatePicksCrons();
    const tick = schedule.mock.calls[0][1] as () => void;
    let release: () => void = () => undefined;
    run.mockImplementationOnce(() => new Promise((r) => { release = () => r({ week: 'w', outcome: 'ok' }); }));
    tick();
    await new Promise((r) => setImmediate(r)); // let the first run start
    tick(); // overlapping tick while the first is still running
    await new Promise((r) => setImmediate(r));
    expect(instrument).toHaveBeenCalledTimes(1);
    expect(instrument.mock.calls[0][0]).toBe('SparkDatePicks');
    release();
    await new Promise((r) => setImmediate(r));
    tick();
    await new Promise((r) => setImmediate(r));
    expect(run).toHaveBeenCalledTimes(2);
  });
});
