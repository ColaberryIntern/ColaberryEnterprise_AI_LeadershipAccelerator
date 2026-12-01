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
      ? [{ id: 'r1', story_id: 'STORY-P8', text: OLD_P8 }, { id: 'r2', story_id: 'STORY-P8', text: 'hand edited, nothing to match' },
        { id: 'r3', story_id: 'STORY-P4', text: 'Route each open need to Sharath (via the collection form) or Kes, whoever is in that week.' }]
      : []));
    const changes = await plan();
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ id: 'r1', column: 'build', applied: ['P8-ali-marks'] });
    expect(changes.handEdited).toBe(1); // r3: P4's sentence was reworded by a person, so it is reported and left alone
    expect(changes[0].after).toContain('Ali marks the pursuit submitted');
  });

  it('a second run over already-patched text plans nothing (idempotent)', async () => {
    mockQuery.mockImplementation(async (sql: string) => (/ build AS text/.test(sql)
      ? [{ id: 'r1', story_id: 'STORY-P8', text: OLD_P8.replace('", mark the pursuit submitted with', '", attach the receipt reference; Ali marks the pursuit submitted (a full-admin action) with') }]
      : []));
    const again = await plan();
    expect([...again]).toEqual([]);
    expect(again.handEdited).toBe(0); // already patched: done, not hand-edited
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

describe('apply and restore against an in-memory student_tasks', () => {
  // A tiny table that executes the script's own UPDATE statements, so the SQL itself is what is tested.
  const fs = jest.requireActual('fs') as typeof import('fs');
  const os = jest.requireActual('os') as typeof import('os');
  const path = jest.requireActual('path') as typeof import('path');
  const ROW_ID = '11111111-1111-4111-8111-111111111111';
  let table: Record<string, Record<string, string>>;
  const sqlSeen: string[] = [];
  beforeEach(() => {
    sqlSeen.length = 0;
    table = { [ROW_ID]: { build: OLD_P8, narrative: 'n', due_on: '2026-12-04', blocked_by: '["STORY-P7"]', verified_at: '' } };
    mockQuery.mockImplementation(async (sql: string, opts: { replacements: Record<string, string> }) => {
      sqlSeen.push(sql);
      if (sql.startsWith('SELECT')) {
        const c = / (narrative|build) AS text/.exec(sql)![1];
        return Object.entries(table).map(([id, r]) => ({ id, story_id: 'STORY-P8', text: r[c] }));
      }
      const m = /^UPDATE student_tasks SET (\w+) = :(after|before), updated_at = NOW\(\) WHERE id = :id AND (\w+) = :(before|after)$/.exec(sql);
      if (!m) throw new Error('unexpected SQL ' + sql);
      const row = table[opts.replacements.id];
      if (!row || row[m[3]] !== opts.replacements[m[4]]) return [undefined, { rowCount: 0 }];
      row[m[1]] = opts.replacements[m[2]];
      return [undefined, { rowCount: 1 }];
    });
  });
  const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rw-')), 'snap.json');

  it('apply writes the snapshot first, changes only the text column, and restore puts it back', async () => {
    const { apply, restore } = jest.requireActual('../rewordBoardStories') as typeof import('../rewordBoardStories');
    const snap = tmp();
    const changes = await plan();
    expect(await apply(changes, snap)).toBe(1);
    expect(fs.existsSync(snap)).toBe(true);
    expect(table[ROW_ID].build).toContain('Ali marks the pursuit submitted');
    expect(table[ROW_ID]).toMatchObject({ due_on: '2026-12-04', blocked_by: '["STORY-P7"]', verified_at: '' });
    for (const s of sqlSeen.filter((x) => x.startsWith('UPDATE'))) expect(s).not.toMatch(/due_on|blocked_by|verified_at|position|acceptance|story_id\s*=/);
    expect(await restore(snap)).toBe(1);
    expect(table[ROW_ID].build).toBe(OLD_P8);
  });

  it('restore leaves a row a person edited after apply; a second apply plans 0 and never replaces the snapshot', async () => {
    const { apply, restore } = jest.requireActual('../rewordBoardStories') as typeof import('../rewordBoardStories');
    const snap = tmp();
    await apply(await plan(), snap);
    const saved = fs.readFileSync(snap, 'utf8');
    table[ROW_ID].build = 'Edited by Kes after the reword.';
    expect(await restore(snap)).toBe(0);
    expect(table[ROW_ID].build).toBe('Edited by Kes after the reword.');
    expect(await apply(await plan(), snap)).toBe(0); // nothing to do, so no write at all
    expect(fs.readFileSync(snap, 'utf8')).toBe(saved);
    await expect(apply([{ id: ROW_ID, story_id: null, column: 'build', before: 'a', after: 'b', applied: ['x'] }], snap)).rejects.toThrow(/EEXIST/);
  });

  it('restore refuses a snapshot naming any other column, before any SQL runs', async () => {
    const { restore } = jest.requireActual('../rewordBoardStories') as typeof import('../rewordBoardStories');
    const snap = tmp();
    fs.writeFileSync(snap, JSON.stringify({ at: 'x', changes: [{ id: ROW_ID, story_id: null, column: 'verified_at = NULL, build', before: 'a', after: 'b', applied: [] }] }));
    const n = sqlSeen.length;
    await expect(restore(snap)).rejects.toThrow();
    expect(sqlSeen.length).toBe(n);
  });
});
