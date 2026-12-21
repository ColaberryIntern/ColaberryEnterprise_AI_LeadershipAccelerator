/**
 * One queue action at a time per slot (BE7.4 BREAK: double click, revision changed under you).
 *
 * The queue's actions check the revision the person saw and then write through the composer services,
 * which each write on their own. Without a lock, two saves made at the same revision both pass the check
 * and the last one silently wins; two approve clicks both pay for the talent review. Holding a Postgres
 * advisory lock keyed on the slot for the length of the action makes the second action wait, then re-read
 * the post and meet the new revision (409 StaleRevision), or find the work done.
 *
 * The lock lives in its own transaction; the composer writes run on other connections, which is fine
 * because nothing inside takes this lock. The transaction ends when the action does, success or throw,
 * which releases the lock (pg_advisory_xact_lock). Failure modes: the database is unreachable (the
 * action fails before any write and the person retries); the action throws (the lock is released and
 * the error reaches the route unchanged).
 *
 * Unit tests that run on fake models mock this module with a pass-through; the real lock is proven in
 * brandQueueLock.integration.test.ts against Postgres.
 */
export async function withSlotLock<T>(slotId: string, action: () => Promise<T>): Promise<T> {
  const { sequelize } = await import('../../config/database');
  return sequelize.transaction(async (transaction) => {
    await sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:key))', { replacements: { key: `brand_queue_slot:${slotId}` }, transaction });
    return action();
  });
}
