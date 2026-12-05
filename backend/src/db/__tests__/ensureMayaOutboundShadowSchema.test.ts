/**
 * The shadow record's DDL, and the one thing it must be INCAPABLE of.
 *
 * `maya_outbound_shadow_scores` exists to hold evidence: what the confidence score said when a
 * message was queued, kept so it can be compared against the decision a person then made. The
 * risk it carries is not that it stores the wrong number. It is that a table sitting beside the
 * approval queue, written on the composing path, grows a `status` or a `decided_by` and quietly
 * becomes a second place a decision can live - one with no `chk_moa_decider_is_a_person` on it.
 *
 * SQL cannot assert the absence of a column, so `FORBIDDEN_COLUMNS` is enforced here instead, in
 * both directions: every column the DDL creates is one the module declares, and none of them is
 * a forbidden one. Adding `decided_by` to this table fails the build.
 *
 * The comment stripper is lifted from `ensureMayaOutboundApprovalSchema.test.ts` for the reason
 * recorded there: that suite's first run failed because the DDL's own prose named the thing it
 * was forbidding, and the instrument read the description as the thing. The control below pins
 * the stripping, because without it every "the DDL does not contain X" assertion could pass by
 * accident.
 */

const mockQuery = jest.fn();

jest.mock('../../config/database', () => ({
  sequelize: { query: (...a: unknown[]) => mockQuery(...a) },
}));
jest.mock('../ensureAgentDomainProjectSchema', () => ({
  normalizeNameRows: (rows: unknown) => (rows as Array<Record<string, string>>)
    .map((r) => String(Object.values(r)[0])),
}));

import {
  FORBIDDEN_COLUMNS,
  REQUIRED_CHECKS,
  REQUIRED_COLUMNS,
  REQUIRED_INDEXES,
  REQUIRED_TABLES,
  ROLLBACK_STATEMENTS,
  assertMayaOutboundShadowSchema,
  ensureMayaOutboundShadowSchema,
  ensureMayaOutboundShadowSchemaGuarded,
} from '../ensureMayaOutboundShadowSchema';
import { activeBootCall, serverSourceText } from './helpers/bootCalls';

const T = 'maya_outbound_shadow_scores';

beforeEach(() => { jest.clearAllMocks(); });

function stripSqlComments(sql: string): string {
  return sql.split('\n').map((line) => line.replace(/--[^\n]*/, '')).join('\n');
}

async function issued(strip = true): Promise<string> {
  // Cleared, not just re-stubbed. Two calls in one test otherwise read the first run's
  // statements as well as the second's, which made the stripper's own control compare one set of
  // raw SQL against two sets of stripped SQL and fail on length.
  mockQuery.mockReset();
  mockQuery.mockResolvedValue([]);
  await ensureMayaOutboundShadowSchema();
  const sql = mockQuery.mock.calls.map((c) => String(c[0])).join('\n');
  return strip ? stripSqlComments(sql) : sql;
}

/**
 * The column names the CREATE TABLE actually declares.
 *
 * Parsed from the statement rather than taken from the module's own list, so this is a reading of
 * the SQL and not a restatement of the declaration it is checking.
 */
async function declaredColumns(): Promise<string[]> {
  const sql = await issued();
  const body = sql.slice(sql.indexOf('(') + 1);
  const out: string[] = [];
  for (const raw of body.split('\n')) {
    const line = raw.trim();
    // A column definition is `name TYPE ...`; a constraint line starts with CONSTRAINT, and a
    // closing paren or an index statement is neither.
    const m = /^([a-z_][a-z0-9_]*)\s+(UUID|TEXT|SMALLINT|JSONB|TIMESTAMPTZ)\b/i.exec(line);
    if (m && m[1].toUpperCase() !== 'CONSTRAINT') out.push(m[1]);
  }
  return out;
}

describe('the DDL creates the columns the module declares, and no others', () => {
  it('declares every REQUIRED_COLUMN', async () => {
    const cols = await declaredColumns();
    for (const q of REQUIRED_COLUMNS) {
      expect(cols).toContain(q.replace(`${T}.`, ''));
    }
  });

  /**
   * The other direction. `created_at` is the one column the DDL creates that REQUIRED_COLUMNS
   * deliberately omits, exactly as the approvals module omits its own timestamps: the assert is
   * about the columns that carry meaning. Naming it here rather than loosening the comparison
   * keeps the check exact.
   */
  it('creates NOTHING the module has not declared', async () => {
    const declared = new Set([...REQUIRED_COLUMNS.map((c) => c.replace(`${T}.`, '')), 'created_at']);
    for (const col of await declaredColumns()) {
      expect([...declared]).toContain(col);
    }
  });

  it('creates none of the FORBIDDEN columns, so this table cannot hold a decision', async () => {
    const cols = await declaredColumns();
    for (const forbidden of FORBIDDEN_COLUMNS) {
      expect(cols).not.toContain(forbidden);
    }
  });

  /** The control for the test above: the parser does find a column when one is there. */
  it('control: the column parser is actually reading columns', async () => {
    const cols = await declaredColumns();
    expect(cols).toContain('approval_id');
    expect(cols).toContain('percent');
    expect(cols.length).toBeGreaterThanOrEqual(REQUIRED_COLUMNS.length);
  });

  /** The control for the comment stripper, pinned the same way the sibling suite pins it. */
  it('control: the stripper removes prose and the prose exists to be removed', async () => {
    const raw = await issued(false);
    const clean = await issued(true);
    expect(raw).toContain('--');
    expect(clean).not.toContain('--');
    expect(raw.length).toBeGreaterThan(clean.length);
  });
});

describe('what the DDL enforces', () => {
  it('ties every reading to a queued message, and cascades rather than orphaning', async () => {
    const sql = await issued();
    expect(sql).toMatch(/approval_id UUID NOT NULL REFERENCES maya_outbound_approvals\(id\)/);
    expect(sql).toContain('ON DELETE CASCADE');
  });

  it('allows one reading per message only', async () => {
    expect(await issued()).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS uq_moss_approval_id/);
  });

  it('keeps percent nullable, because no score is not a zero score', async () => {
    const sql = await issued();
    expect(sql).toMatch(/percent SMALLINT,/);
    expect(sql).not.toMatch(/percent SMALLINT NOT NULL/);
    expect(sql).toContain('percent IS NULL OR (percent >= 0 AND percent <= 100)');
  });

  it('rejects a non-array inputs blob, which the sweep would silently measure as nothing', async () => {
    expect(await issued()).toContain("jsonb_typeof(inputs) = 'array'");
  });

  it('declares each required index and check', async () => {
    const sql = await issued();
    for (const i of REQUIRED_INDEXES) expect(sql).toContain(i);
    for (const c of REQUIRED_CHECKS) expect(sql).toContain(c);
  });

  it('writes nothing and decides nothing: the DDL has no DML in it', async () => {
    const sql = (await issued()).toUpperCase();
    expect(sql).not.toMatch(/\bINSERT\b/);
    expect(sql).not.toMatch(/\bUPDATE\b/);
    expect(sql).not.toMatch(/\bDELETE FROM\b/);
    expect(sql).not.toMatch(/\bTRIGGER\b/);
  });

  it('reverts whole, because the module owns the table', () => {
    expect(ROLLBACK_STATEMENTS).toEqual([`DROP TABLE IF EXISTS ${T}`]);
  });
});

describe('the assert reads information_schema rather than trusting the ensure', () => {
  function rowsFor(names: ReadonlyArray<string>): Array<Record<string, string>> {
    return names.map((n) => ({ name: n }));
  }

  /** Tables, then columns, then indexes, then checks: the order the assert queries in. */
  function happyPath(): void {
    mockQuery
      .mockResolvedValueOnce(rowsFor(REQUIRED_TABLES))
      .mockResolvedValueOnce(rowsFor([...REQUIRED_COLUMNS]))
      .mockResolvedValueOnce(rowsFor(REQUIRED_INDEXES))
      .mockResolvedValueOnce(rowsFor(REQUIRED_CHECKS));
  }

  it('passes when every post-condition is present', async () => {
    happyPath();
    await expect(assertMayaOutboundShadowSchema()).resolves.toBeUndefined();
  });

  it('fails when the table is missing', async () => {
    mockQuery.mockResolvedValueOnce([]);
    await expect(assertMayaOutboundShadowSchema()).rejects.toThrow(/missing table/);
  });

  it('fails when a required column is missing', async () => {
    mockQuery
      .mockResolvedValueOnce(rowsFor(REQUIRED_TABLES))
      .mockResolvedValueOnce(rowsFor(REQUIRED_COLUMNS.filter((c) => !c.endsWith('.percent'))))
      .mockResolvedValueOnce(rowsFor(REQUIRED_INDEXES))
      .mockResolvedValueOnce(rowsFor(REQUIRED_CHECKS));
    await expect(assertMayaOutboundShadowSchema()).rejects.toThrow(/missing column/);
  });

  /**
   * THE ONE THAT MATTERS. A live table that grew `decided_by` would satisfy every required-column
   * check while having become a place a decision can be written. The assert catches it against
   * the real database, not only against the DDL this repo ships.
   */
  it('fails when the LIVE table has grown a forbidden column', async () => {
    mockQuery
      .mockResolvedValueOnce(rowsFor(REQUIRED_TABLES))
      .mockResolvedValueOnce(rowsFor([...REQUIRED_COLUMNS, `${T}.decided_by`]))
      .mockResolvedValueOnce(rowsFor(REQUIRED_INDEXES))
      .mockResolvedValueOnce(rowsFor(REQUIRED_CHECKS));
    await expect(assertMayaOutboundShadowSchema())
      .rejects.toThrow(/forbidden column maya_outbound_shadow_scores\.decided_by is present/);
  });

  it('fails when an index or a check is missing', async () => {
    mockQuery
      .mockResolvedValueOnce(rowsFor(REQUIRED_TABLES))
      .mockResolvedValueOnce(rowsFor([...REQUIRED_COLUMNS]))
      .mockResolvedValueOnce(rowsFor([]))
      .mockResolvedValueOnce(rowsFor(REQUIRED_CHECKS));
    await expect(assertMayaOutboundShadowSchema()).rejects.toThrow(/missing index/);
  });
});

describe('the ensure and the guard', () => {
  it('swallows a statement failure into a warn rather than throwing', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockQuery.mockRejectedValue(new Error('relation does not exist'));
    await expect(ensureMayaOutboundShadowSchema()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('CANNOT REJECT, because boot calls it', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockQuery.mockRejectedValue(new Error('down'));
    const result = await ensureMayaOutboundShadowSchemaGuarded();
    expect(result.ok).toBe(false);
    expect(result.error_class).toBeTruthy();
    warn.mockRestore();
  });
});

describe('boot wiring', () => {
  // `activeBootCall` rather than indexOf: an independent review proved that commenting out a
  // boot call while leaving the line in place passed every test that used plain text search.
  it('is called at boot', () => {
    expect(activeBootCall('ensureMayaOutboundShadowSchemaGuarded()')).toBeGreaterThan(-1);
  });

  it('is the GUARDED form, so an evidence table cannot crash the boot', () => {
    expect(activeBootCall('await ensureMayaOutboundShadowSchema()')).toBe(-1);
  });

  /**
   * ORDER MATTERS. `approval_id` carries a foreign key to `maya_outbound_approvals`, so the
   * CREATE TABLE fails outright if the approvals table does not exist yet. A reordering would
   * show up as a permanently warn-logged, permanently absent shadow table, which is exactly the
   * kind of silent nothing an evidence log is prone to.
   */
  it('runs AFTER the approvals schema it references', () => {
    const approvals = activeBootCall('ensureMayaOutboundApprovalSchemaGuarded()');
    const shadow = activeBootCall('ensureMayaOutboundShadowSchemaGuarded()');
    expect(approvals).toBeGreaterThan(-1);
    expect(shadow).toBeGreaterThan(approvals);
  });

  /** The control: the boot source really is being read, and a made-up call is not found. */
  it('control: a call that does not exist is reported as absent', () => {
    expect(serverSourceText().length).toBeGreaterThan(1000);
    expect(activeBootCall('ensureMayaOutboundShadowSchemaThatDoesNotExist()')).toBe(-1);
  });
});
