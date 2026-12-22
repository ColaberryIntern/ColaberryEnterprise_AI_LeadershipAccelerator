// The Student inactivity alert's read: only a COMPLETED lesson card counts as activity (Taiwo, 2026-12-22).
// The database is faked; these tests pin what the query asks for, so a later edit cannot quietly widen it again.
const mockQuery = jest.fn();
jest.mock('../../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => mockQuery(...a) } }));

import { ACTIVITY_SQL, readActivity } from '../triggerQueries';

describe('Student inactivity: what counts as activity', () => {
  beforeEach(() => mockQuery.mockReset());

  it('reads only completed cards, never opened cards or page visits', () => {
    expect(ACTIVITY_SQL).toMatch(/p\.status = 'completed'/);
    expect(ACTIVITY_SQL).not.toMatch(/in_progress/);
    expect(ACTIVITY_SQL).not.toMatch(/student_navigation_events/);
    expect(ACTIVITY_SQL).toMatch(/COALESCE\(p\.completed_at, p\.updated_at\)/);
  });

  it('passes the cutoff as a bound replacement, not interpolated', async () => {
    mockQuery.mockResolvedValue([{ id: 'e1', full_name: 'A', since: '2026-11-01', last_card: null }]);
    const cutoff = new Date('2026-12-15T00:00:00.000Z');
    const rows = await readActivity(cutoff);
    expect(rows).toEqual([{ id: 'e1', full_name: 'A', since: '2026-11-01', last_card: null }]);
    const [sql, opts] = mockQuery.mock.calls[0] as [string, { replacements: Record<string, unknown> }];
    expect(sql).toBe(ACTIVITY_SQL);
    expect(opts.replacements).toEqual({ cutoff });
    expect(sql).not.toContain(cutoff.toISOString());
  });

  it('surfaces a database failure to the trigger engine instead of returning an empty list', async () => {
    mockQuery.mockRejectedValue(new Error('connection lost'));
    await expect(readActivity(new Date())).rejects.toThrow('connection lost');
  });
});
