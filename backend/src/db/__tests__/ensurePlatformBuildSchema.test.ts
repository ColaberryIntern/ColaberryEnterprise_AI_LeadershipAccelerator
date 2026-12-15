/**
 * ensurePlatformBuildSchema: applies additive DDL and REJECTS when it cannot, in both halves:
 * a failing statement, and a table missing after a clean apply. Query layer mocked.
 */
jest.mock('../../config/database', () => ({
  sequelize: { query: jest.fn() },
}));

/* eslint-disable @typescript-eslint/no-var-requires */
const { sequelize } = require('../../config/database') as { sequelize: { query: jest.Mock } };
const {
  ensurePlatformBuildSchema,
  PlatformBuildSchemaError,
  PLATFORM_BUILD_TABLES,
} = require('../ensurePlatformBuildSchema') as typeof import('../ensurePlatformBuildSchema');

const tablesPresent = (present: boolean[]) => {
  const row: Record<string, boolean> = {};
  present.forEach((p, i) => { row[`t${i}`] = p; });
  return [[row]];
};

beforeEach(() => sequelize.query.mockReset());

describe('ensurePlatformBuildSchema', () => {
  it('resolves when every statement applies and both tables exist', async () => {
    sequelize.query.mockImplementation(async (sql: string) =>
      (sql.includes('information_schema') ? tablesPresent(PLATFORM_BUILD_TABLES.map(() => true)) : [[]]));
    await expect(ensurePlatformBuildSchema()).resolves.toBeUndefined();
  });

  it('every statement is idempotent (IF NOT EXISTS)', async () => {
    sequelize.query.mockImplementation(async (sql: string) =>
      (sql.includes('information_schema') ? tablesPresent(PLATFORM_BUILD_TABLES.map(() => true)) : [[]]));
    await ensurePlatformBuildSchema();
    const ddl = sequelize.query.mock.calls.map((c) => String(c[0])).filter((s) => !s.includes('information_schema'));
    expect(ddl.length).toBeGreaterThan(0);
    // A CREATE is idempotent by IF NOT EXISTS. Each ALTER that widens the kind check is
    // idempotent by its own guard, and the guard must name the kind THAT block adds: a fourth
    // kind guarded on the third (a copy-paste that is easy to make and silent to live with)
    // would re-run the ALTER on every boot, or never run it at all on a box already widened.
    // Asserting the pairing rather than one literal is what makes this survive a fifth kind.
    for (const s of ddl) {
      if (!s.startsWith('DO $$')) {
        expect(s).toMatch(/IF NOT EXISTS/);
        continue;
      }
      const adds = /ADD CONSTRAINT platform_build_artifacts_kind_check\s+CHECK \(kind IN \(([^)]*)\)\)/.exec(s);
      expect(adds).not.toBeNull();
      const kinds = (adds as RegExpExecArray)[1].split(',').map((k) => k.trim().replace(/'/g, ''));
      const newest = kinds[kinds.length - 1];
      expect(s).toContain(`NOT LIKE '%${newest}%'`);
    }
  });

  it('every widening keeps the kinds that were already allowed, so no stored row is orphaned', async () => {
    sequelize.query.mockImplementation(async (sql: string) =>
      (sql.includes('information_schema') ? tablesPresent(PLATFORM_BUILD_TABLES.map(() => true)) : [[]]));
    await ensurePlatformBuildSchema();
    const ddl = sequelize.query.mock.calls.map((c) => String(c[0])).filter((s) => s.startsWith('DO $$'));
    let previous = ['command_center', 'demo'];
    for (const s of ddl) {
      const adds = /CHECK \(kind IN \(([^)]*)\)\)/.exec(s) as RegExpExecArray;
      const kinds = adds[1].split(',').map((k) => k.trim().replace(/'/g, ''));
      for (const k of previous) expect(kinds).toContain(k);
      previous = kinds;
    }
    expect(previous).toEqual(['command_center', 'demo', 'product_demo', 'walkthrough_video']);
  });

  it('widens the kind check to product_demo on a table that already exists, and on a new one', async () => {
    sequelize.query.mockImplementation(async (sql: string) =>
      (sql.includes('information_schema') ? tablesPresent(PLATFORM_BUILD_TABLES.map(() => true)) : [[]]));
    await ensurePlatformBuildSchema();
    const ddl = sequelize.query.mock.calls.map((c) => String(c[0])).join('\n');
    expect(ddl).toMatch(/kind TEXT NOT NULL CHECK \(kind IN \('command_center','demo','product_demo'\)\)/);
    expect(ddl).toMatch(/ADD CONSTRAINT platform_build_artifacts_kind_check\s+CHECK \(kind IN \('command_center','demo','product_demo'\)\)/);
  });

  it('allows only one live run per project, so a republish cannot start a second paid run', async () => {
    sequelize.query.mockImplementation(async (sql: string) =>
      (sql.includes('information_schema') ? tablesPresent(PLATFORM_BUILD_TABLES.map(() => true)) : [[]]));
    await ensurePlatformBuildSchema();
    const ddl = sequelize.query.mock.calls.map((c) => String(c[0])).join('\n');
    expect(ddl).toMatch(/UNIQUE INDEX IF NOT EXISTS uq_platform_build_runs_live\s+ON platform_build_runs \(project_id\) WHERE status <> 'failed'/);
    expect(ddl).toMatch(/uq_platform_build_artifacts_active\s+ON platform_build_artifacts \(project_id, kind\) WHERE status = 'active'/);
  });

  it('rejects when a statement fails', async () => {
    sequelize.query.mockRejectedValueOnce(new Error('permission denied'));
    await expect(ensurePlatformBuildSchema()).rejects.toBeInstanceOf(PlatformBuildSchemaError);
  });

  it('rejects when a table is missing after a clean apply', async () => {
    sequelize.query.mockImplementation(async (sql: string) =>
      (sql.includes('information_schema') ? tablesPresent([true, false]) : [[]]));
    await expect(ensurePlatformBuildSchema()).rejects.toThrow(/platform_build_artifacts missing/);
  });
});
