/**
 * OPT-IN INTEGRATION TEST (BE7.4 BREAK): the queue's slot lock against a real Postgres.
 *
 * The unit suites use an in-process stand-in (fixtures/inProcessSlotLock.ts). What only Postgres can prove:
 *  1. Two actions on one slot run one after the other: the second starts only after the first has finished.
 *  2. Actions on different slots do not wait for each other.
 *  3. An action that throws releases the lock, and its error reaches the caller unchanged.
 *  4. The composer's approval (withItemSlotLock, keyed on the post) waits for a queue action on the same slot, and a
 *     post on no brand slot runs at once.
 *
 * Runs under scripts/ci/runIntegrationSuites.js (one disposable database per suite). With no DATABASE_URL it
 * SKIPS loudly. It writes nothing; it only takes advisory locks.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;

if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[brandQueueLock.integration] SKIPPED: no DATABASE_URL. The advisory lock needs a real Postgres.');
}

const SLOT_A = '00000000-0000-4000-8000-00000000a001';
const SLOT_B = '00000000-0000-4000-8000-00000000b002';
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describeIfDb('Brand queue slot lock (requires DATABASE_URL)', () => {
  let withSlotLock: <T>(slotId: string, action: () => Promise<T>) => Promise<T>;
  let withItemSlotLock: <T>(itemId: string, action: () => Promise<T>, slotIdsFor?: (itemId: string) => Promise<string[]>) => Promise<T>;
  let close: () => Promise<void>;

  beforeAll(async () => {
    ({ withSlotLock, withItemSlotLock } = await import('../queueLock'));
    const { sequelize } = await import('../../../config/database');
    close = () => sequelize.close();
  });
  afterAll(async () => { await close(); });

  it('two actions on one slot never overlap: the second starts after the first ends', async () => {
    const trace: string[] = [];
    const action = (name: string) => async () => { trace.push(`${name} start`); await pause(300); trace.push(`${name} end`); return name; };
    const results = await Promise.all([withSlotLock(SLOT_A, action('first')), withSlotLock(SLOT_A, action('second'))]);
    expect(results.sort()).toEqual(['first', 'second']);
    expect(trace[1]).toMatch(/ end$/);
    expect(trace[2]).toMatch(/ start$/);
  });

  it('actions on different slots run side by side', async () => {
    const trace: string[] = [];
    const action = (name: string) => async () => { trace.push(`${name} start`); await pause(300); trace.push(`${name} end`); };
    await Promise.all([withSlotLock(SLOT_A, action('a')), withSlotLock(SLOT_B, action('b'))]);
    expect(trace.slice(0, 2).every((t) => t.endsWith(' start'))).toBe(true);
  });

  it('a throwing action releases the lock and its error reaches the caller', async () => {
    class Refused extends Error {}
    await expect(withSlotLock(SLOT_A, async () => { throw new Refused('no'); })).rejects.toBeInstanceOf(Refused);
    const started = Date.now();
    await expect(withSlotLock(SLOT_A, async () => 'next')).resolves.toBe('next');
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('the composer approval waits for a queue action on the same slot; a post on no slot does not wait', async () => {
    const trace: string[] = [];
    const action = (name: string) => async () => { trace.push(`${name} start`); await pause(300); trace.push(`${name} end`); return name; };
    const onSlotA = async () => [SLOT_A];
    const noSlot = async () => [];
    const queue = withSlotLock(SLOT_A, action('queue'));
    await pause(50);
    const started = Date.now();
    const free = await withItemSlotLock('item-without-slot', async () => Date.now() - started, noSlot);
    expect(free).toBeLessThan(200);
    await Promise.all([queue, withItemSlotLock('item-on-slot-a', action('composer'), onSlotA)]);
    expect(trace).toEqual(['queue start', 'queue end', 'composer start', 'composer end']);
  });
});
