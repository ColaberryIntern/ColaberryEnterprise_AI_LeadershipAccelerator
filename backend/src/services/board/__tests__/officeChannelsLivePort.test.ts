/**
 * WC2.2 grade-1 fix (CC-20261205-sch1): liveMessagePort.list returns the NEWEST `limit` messages of a long channel, oldest
 * first. The fake RoomMessage below honours the query it is given (where, order, limit), so a query that sorted ASC (the
 * portal's listMessages) or forgot the limit or the filters would return the wrong rows here.
 */
const mockFindAll = jest.fn();
jest.mock('../../../models/RoomMessage', () => ({ __esModule: true, default: { findAll: (...a: unknown[]) => mockFindAll(...a) } }));

import { Op } from 'sequelize';
import { liveMessagePort } from '../officeChannels';

interface Row { id: string; room_id: string; enrollment_id: string | null; sender_name: string; content: string; created_at: Date; deleted_at: Date | null; moderation_state: string }
const T0 = Date.parse('2026-12-08T10:00:00Z');
const rows: Row[] = [];
for (let i = 1; i <= 150; i++) rows.push({ id: 'm' + i, room_id: 'R', enrollment_id: 'e' + (i % 3), sender_name: 'S' + i, content: 'c' + i, created_at: new Date(T0 + i * 1000), deleted_at: null, moderation_state: 'visible' });
rows.push({ id: 'gone', room_id: 'R', enrollment_id: 'e1', sender_name: 'x', content: 'deleted', created_at: new Date(T0 + 999_000), deleted_at: new Date(), moderation_state: 'visible' });
rows.push({ id: 'hidden', room_id: 'R', enrollment_id: 'e1', sender_name: 'x', content: 'removed', created_at: new Date(T0 + 998_000), deleted_at: null, moderation_state: 'removed' });
rows.push({ id: 'other-room', room_id: 'Q', enrollment_id: 'e1', sender_name: 'x', content: 'elsewhere', created_at: new Date(T0 + 997_000), deleted_at: null, moderation_state: 'visible' });

beforeEach(() => {
  mockFindAll.mockReset();
  mockFindAll.mockImplementation(async (q: { where: Record<string, unknown>; order: [string, string][]; limit: number }) => {
    const states = (q.where.moderation_state as Record<symbol, string[]>)[Op.in as unknown as symbol];
    let out = rows.filter((r) => r.room_id === q.where.room_id && (q.where.deleted_at === null ? r.deleted_at === null : true) && states.includes(r.moderation_state));
    const [[col, dir]] = q.order;
    out = out.sort((a, b) => ((a as never)[col] < (b as never)[col] ? -1 : 1) * (dir === 'DESC' ? -1 : 1));
    return out.slice(0, q.limit);
  });
});

it('a 150-message channel: the newest 100, oldest first, with deleted, removed and other-room messages left out', async () => {
  const out = await liveMessagePort.list({ enrollmentId: 'e1', isAdmin: true }, 'R', 100);
  expect(out).toHaveLength(100);
  expect(out[0].id).toBe('m51'); expect(out[99].id).toBe('m150');
  for (let i = 1; i < out.length; i++) expect(new Date(out[i].created_at as Date).getTime()).toBeGreaterThan(new Date(out[i - 1].created_at as Date).getTime());
  expect(out.map((m) => m.id)).not.toEqual(expect.arrayContaining(['gone', 'hidden', 'other-room']));
  expect(Object.keys(out[0]).sort()).toEqual(['content', 'created_at', 'enrollment_id', 'id', 'sender_name']);
});

it('a short channel comes back whole, oldest first', async () => {
  const out = await liveMessagePort.list({ enrollmentId: 'e1', isAdmin: true }, 'R', 500);
  expect(out).toHaveLength(150); expect(out[0].id).toBe('m1'); expect(out[149].id).toBe('m150');
});
