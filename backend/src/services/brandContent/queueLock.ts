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
  return lockSlots([slotId], action);
}

/** The brand slots that hold a post. A post outside the brand engine has none. */
export type SlotIdsForItem = (itemId: string) => Promise<string[]>;

export const defaultSlotIdsForItem: SlotIdsForItem = async (itemId) => {
  const { ContentPlanSlot } = await import('../../models');
  const rows = (await ContentPlanSlot.findAll({ where: { content_item_id: itemId }, attributes: ['id'] })) as unknown as Array<{ id: string }>;
  return rows.map((r) => r.id);
};

/**
 * The same lock for an action that starts from a post, not a slot: the composer's approval route. Without it a
 * double click there (or a click there while the queue acts on the same slot) could pay for the talent review
 * twice. A post on no brand slot runs unlocked, exactly as before. The lock key is the slot's, so the composer and
 * the queue wait for each other. Several slots (not expected) are locked in sorted order, so two callers never
 * deadlock. Never call this from inside withSlotLock for the same slot: the inner lock would wait on the outer one.
 */
export async function withItemSlotLock<T>(itemId: string, action: () => Promise<T>, slotIdsFor: SlotIdsForItem = defaultSlotIdsForItem): Promise<T> {
  const slotIds = [...new Set(await slotIdsFor(itemId))].sort();
  if (slotIds.length === 0) return action();
  return lockSlots(slotIds, action);
}

async function lockSlots<T>(slotIds: string[], action: () => Promise<T>): Promise<T> {
  const { sequelize } = await import('../../config/database');
  return sequelize.transaction(async (transaction) => {
    for (const slotId of slotIds) {
      await sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:key))', { replacements: { key: `brand_queue_slot:${slotId}` }, transaction });
    }
    return action();
  });
}
