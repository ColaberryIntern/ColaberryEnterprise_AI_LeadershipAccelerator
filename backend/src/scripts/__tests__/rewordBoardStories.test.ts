const mockQuery = jest.fn();
jest.mock('../../config/database', () => ({
  sequelize: { query: (...a: unknown[]) => mockQuery(...a), transaction: async (f: (t: unknown) => unknown) => f({ tx: true }), close: jest.fn() },
}));

import { plan } from '../rewordBoardStories';

/**
 * TB3.1/TB3.2 (CC-20261130-u0st): the reword script only plans rows that still hold an OLD sentence, reads only the two
 * text columns, and never names the columns a learner's progress lives in.
 */
const OLD_P8 = 'After Sharath confirms the portal submission of "Herriman", mark the pursuit submitted with the real submission date. Never mark submitted on your own.';

beforeEach(() => mockQuery.mockReset());

describe('rewordBoardStories.plan', () => {
  it('plans a change only for rows whose text still holds an old sentence; the rest are left alone', async () => {
    mockQuery.mockImplementation(async (sql: string) => (/ build AS text/.test(sql)
      ? [{ id: 'r1', story_id: 'STORY-P8', text: OLD_P8 }, { id: 'r2', story_id: 'STORY-P8', text: 'hand edited, nothing to match' }]
      : []));
    const changes = await plan();
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ id: 'r1', column: 'build', applied: ['P8-ali-marks'] });
    expect(changes[0].after).toContain('Ali marks the pursuit submitted');
  });

  it('a second run over already-patched text plans nothing (idempotent)', async () => {
    mockQuery.mockImplementation(async (sql: string) => (/ build AS text/.test(sql)
      ? [{ id: 'r1', story_id: 'STORY-P8', text: OLD_P8.replace('", mark the pursuit submitted with', '", attach the receipt reference; Ali marks the pursuit submitted (a full-admin action) with') }]
      : []));
    expect(await plan()).toEqual([]);
  });

  it('reads only narrative and build, with parameterised anchors, and never touches progress columns', async () => {
    mockQuery.mockResolvedValue([]);
    await plan();
    const sqls = mockQuery.mock.calls.map((c) => String(c[0]));
    expect(sqls).toHaveLength(2);
    for (const s of sqls) {
      expect(s).toMatch(/^SELECT id::text AS id, story_id, (narrative|build) AS text FROM student_tasks WHERE /);
      expect(s).not.toMatch(/verified_at|due_on|blocked_by|position|acceptance/);
      expect(s).not.toContain('%'); // anchors travel as replacements, never inline
    }
  });
});
