/**
 * Stand-in for queueLock.ts in unit tests on fake models: the same contract (one action at a time per slot,
 * released on success or throw) with an in-process queue instead of a Postgres advisory lock.
 * Use: jest.mock('../queueLock', () => require('./fixtures/inProcessSlotLock'));
 * The real lock is proven against Postgres in brandQueueLock.integration.test.ts.
 */
const tails = new Map<string, Promise<void>>();

export async function withSlotLock<T>(slotId: string, action: () => Promise<T>): Promise<T> {
  const previous = tails.get(slotId) ?? Promise.resolve();
  let release: () => void = () => undefined;
  const mine = new Promise<void>((resolve) => { release = resolve; });
  tails.set(slotId, previous.then(() => mine));
  await previous;
  try {
    return await action();
  } finally {
    release();
  }
}
