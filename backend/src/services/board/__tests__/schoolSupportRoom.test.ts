import { ensureSupportRoom, supportRoomSlug, supportRoomDefaults, type SupportRoomStore } from '../schoolSupportRoom';

/** SE1.4 (CC-20261205-sch1): exactly one #support room per batch, created on first open. */
function memRooms(raceOnce = false): SupportRoomStore & { rooms: Map<string, { id: string; defaults: Record<string, unknown> }> } {
  const rooms = new Map<string, { id: string; defaults: Record<string, unknown> }>();
  let raced = !raceOnce;
  return {
    rooms,
    async findOrCreate(slug, defaults) {
      if (!raced) { // another request inserted the same slug between our find and our insert
        raced = true;
        rooms.set(slug, { id: 'winner', defaults });
        throw Object.assign(new Error('duplicate key value violates unique constraint "community_rooms_slug_unique"'), { name: 'SequelizeUniqueConstraintError' });
      }
      if (!rooms.has(slug)) rooms.set(slug, { id: `room-${rooms.size + 1}`, defaults });
      return { id: rooms.get(slug)!.id };
    },
    async findBySlug(slug) { const r = rooms.get(slug); return r ? { id: r.id } : null; },
  };
}

describe('ensureSupportRoom', () => {
  it('creates a cohort-private, persistent, system room keyed on the cohort, and finds it on every later call', async () => {
    const store = memRooms();
    const a = await ensureSupportRoom('c1', store);
    const b = await ensureSupportRoom('c1', store);
    expect(a).toEqual(b); expect(store.rooms.size).toBe(1);
    expect(store.rooms.get(supportRoomSlug('c1'))!.defaults).toMatchObject({ privacy: 'cohort', room_type: 'persistent', linked_cohort_id: 'c1', is_system: true, category: 'your_cohort' });
  });
  it('one room per cohort: two batches get two rooms', async () => {
    const store = memRooms();
    expect((await ensureSupportRoom('c1', store)).id).not.toBe((await ensureSupportRoom('c2', store)).id);
  });
  it('a concurrent first open (unique-index race) returns the winner\'s room, never a second one', async () => {
    const store = memRooms(true);
    expect(await ensureSupportRoom('c1', store)).toEqual({ id: 'winner' });
    expect(store.rooms.size).toBe(1);
  });
  it('any other error propagates (the route answers 500)', async () => {
    const store: SupportRoomStore = { findOrCreate: async () => { throw new Error('db down'); }, findBySlug: async () => null };
    await expect(ensureSupportRoom('c1', store)).rejects.toThrow('db down');
  });
  it('the slug is deterministic and never collides with the batch room (cohort-<id>)', () => {
    expect(supportRoomSlug('c1')).toBe('support-c1');
    expect(supportRoomDefaults('c1').slug).toBe('support-c1');
  });
});
