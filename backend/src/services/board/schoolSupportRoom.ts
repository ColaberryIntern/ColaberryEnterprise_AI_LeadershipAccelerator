/**
 * The #support room of a batch (SE1.4, CC-20261205-sch1): one persistent, cohort-private room per cohort where a student
 * asks for help from SYNAPSE (or the portal) and the support and mentor staff answer.
 *
 * Mirrors cohortRoomService.ensureRoomForCohort: a deterministic slug (`support-<cohortId>`) against the
 * `community_rooms_slug_unique` index makes it idempotent, so it is created lazily the first time any student of the
 * batch opens Connect, and every later call finds it. Access needs nothing new: `privacy: 'cohort'` admits the matching
 * cohort and staff through roomEntitlementService's admin short-circuit, the same rule the batch room relies on.
 *
 * Concurrency: two first-opens at once can both miss the find; the loser's INSERT hits the unique index, and the
 * UniqueConstraintError is answered by reading the winner's row. Exactly one room per cohort, always.
 * Failure: any other error propagates to the route (500, logged); nothing partial is left (one INSERT).
 */
export const supportRoomSlug = (cohortId: string): string => `support-${cohortId}`;

export interface SupportRoomRow { id: string }

export interface SupportRoomStore {
  findOrCreate(slug: string, defaults: Record<string, unknown>): Promise<SupportRoomRow>;
  findBySlug(slug: string): Promise<SupportRoomRow | null>;
}

export function supportRoomDefaults(cohortId: string): Record<string, unknown> {
  return {
    slug: supportRoomSlug(cohortId),
    name: 'Support',
    category: 'your_cohort',
    room_type: 'persistent',
    privacy: 'cohort',
    status: 'active',
    topic: 'Ask the Colaberry support team and mentors. Private to your batch and staff.',
    linked_cohort_id: cohortId,
    is_system: true,
    created_by: 'system',
    metadata: { emoji: '🛟', support: true },
  };
}

export async function ensureSupportRoom(cohortId: string, store: SupportRoomStore = sqlSupportRoomStore): Promise<SupportRoomRow> {
  const slug = supportRoomSlug(cohortId);
  try {
    return await store.findOrCreate(slug, supportRoomDefaults(cohortId));
  } catch (err) {
    if ((err as Error)?.name !== 'SequelizeUniqueConstraintError') throw err;
    const row = await store.findBySlug(slug);
    if (!row) throw err;
    return row;
  }
}

export const sqlSupportRoomStore: SupportRoomStore = {
  async findOrCreate(slug, defaults) {
    const { default: CommunityRoom } = await import('../../models/CommunityRoom');
    const [room] = await CommunityRoom.findOrCreate({ where: { slug }, defaults: defaults as never });
    return { id: String(room.id) };
  },
  async findBySlug(slug) {
    const { default: CommunityRoom } = await import('../../models/CommunityRoom');
    const room = await CommunityRoom.findOne({ where: { slug }, attributes: ['id'] });
    return room ? { id: String(room.id) } : null;
  },
};
