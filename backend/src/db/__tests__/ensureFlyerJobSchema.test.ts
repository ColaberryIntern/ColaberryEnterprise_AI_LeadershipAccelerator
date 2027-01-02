import fs from 'fs';
import path from 'path';
import {
  FLYER_DROP_OUTCOMES, FLYER_JOB_SCHEMA_STATEMENTS, FLYER_JOB_STATUSES, FLYER_REQUIRED_COLUMNS, FLYER_REQUIRED_INDEXES, ensureFlyerJobSchema,
} from '../ensureFlyerJobSchema';

/**
 * FJ1 schema guard: the DDL only adds, the idempotency keys are the ones the rules depend on, the postcondition reports
 * what is missing, and boot calls the ensure right after Synapse Connect (field_lead_sources must exist first).
 * Column lists are written out literally, never derived from the code under test.
 */
const DDL = FLYER_JOB_SCHEMA_STATEMENTS.join('\n');
const SERVER = fs.readFileSync(path.join(__dirname, '..', '..', 'server.ts'), 'utf8');

function tableBody(table: string): string {
  const start = DDL.indexOf(`CREATE TABLE IF NOT EXISTS ${table} (`);
  expect(start).toBeGreaterThanOrEqual(0);
  return DDL.slice(start, DDL.indexOf('\n   )', start));
}
/** FJ2: columns added to a table that is already live. */
const added = (table: string): string[] => [...DDL.matchAll(new RegExp(`^ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS (\\w+) `, 'gm'))].map((m) => m[1]);
const ddlColumns = (table: string): string[] => [...tableBody(table).matchAll(/^\s+([a-z_]+)\s+[A-Z]/gm)].map((m) => m[1]).concat(added(table)).sort();

let spies: jest.SpyInstance[] = [];
beforeEach(() => { spies = (['log', 'warn', 'error'] as const).map((k) => jest.spyOn(console, k).mockImplementation(() => undefined)); });
afterEach(() => { spies.forEach((s) => s.mockRestore()); });

describe('flyer job DDL', () => {
  it('declares exactly the agreed columns', () => {
    expect(ddlColumns('flyer_jobs')).toEqual(['area', 'budget_cents', 'created_at', 'created_by', 'id', 'name', 'paid_at', 'pickup_address', 'pickup_name', 'pickup_notes', 'pickup_order_ref',
      'pickup_store', 'request_id', 'status', 'token_hash', 'updated_at']);
    expect(ddlColumns('flyer_job_cards')).toEqual(['created_at', 'field_lead_source_id', 'id', 'job_id', 'position', 'stop_address', 'stop_name']);
    expect(ddlColumns('flyer_drops')).toEqual(['accuracy_m', 'card_id', 'correlation_id', 'created_at', 'field_lead_source_id', 'id', 'job_id', 'lat', 'lng',
      'outcome', 'photo_purged_at', 'photo_ref', 'place_type', 'reject_reason', 'skip_reason']);
  });

  it('every statement creates, or adds a nullable column, IF NOT EXISTS on its own tables; nothing drops or writes', () => {
    for (const sql of FLYER_JOB_SCHEMA_STATEMENTS) {
      const column = /^ALTER TABLE (\w+) ADD COLUMN IF NOT EXISTS \w+ (VARCHAR\(\d+\)|INTEGER|UUID)$/.exec(sql);
      if (column) { expect(['flyer_jobs', 'flyer_job_cards']).toContain(column[1]); continue; }
      expect(sql).toMatch(/^CREATE (TABLE|UNIQUE INDEX|INDEX) IF NOT EXISTS /);
      expect(sql.replace(/ON DELETE CASCADE/g, '')).not.toMatch(/\b(ALTER|DROP|TRUNCATE|DELETE|UPDATE|INSERT)\b/);
      const target = /^CREATE TABLE IF NOT EXISTS (\w+)/.exec(sql)?.[1] ?? /\bON (\w+)\s*\(/.exec(sql)?.[1];
      expect(['flyer_jobs', 'flyer_job_cards', 'flyer_drops']).toContain(target);
    }
  });

  it('the idempotency keys: one token hash per job, one card per (job, source), one counted drop per card', () => {
    expect([...FLYER_REQUIRED_INDEXES].sort()).toEqual(['uq_flyer_drops_one_counted', 'uq_flyer_job_cards_job_source', 'uq_flyer_jobs_request_id', 'uq_flyer_jobs_token_hash']);
    expect(DDL).toMatch(/uq_flyer_drops_one_counted ON flyer_drops \(card_id\) WHERE outcome <> 'rejected'/);
    expect(DDL).toMatch(/uq_flyer_job_cards_job_source ON flyer_job_cards \(job_id, field_lead_source_id\)/);
    expect(tableBody('flyer_jobs')).toMatch(/token_hash CHAR\(64\) NOT NULL/);
    expect(tableBody('flyer_jobs')).not.toMatch(/\btoken\s+(VARCHAR|TEXT)/);
  });

  it('check constraints list exactly the exported enums, and foreign keys stay in these tables plus field_lead_sources', () => {
    expect(tableBody('flyer_jobs')).toContain(`status IN ('open', 'complete', 'paid')`);
    expect(FLYER_JOB_STATUSES).toEqual(['open', 'complete', 'paid']);
    expect(tableBody('flyer_drops')).toContain(`outcome IN ('verified', 'rejected', 'skipped')`);
    expect(FLYER_DROP_OUTCOMES).toEqual(['verified', 'rejected', 'skipped']);
    for (const r of [...DDL.matchAll(/REFERENCES (\w+)/g)].map((m) => m[1])) {
      expect(['flyer_jobs', 'flyer_job_cards', 'field_lead_sources']).toContain(r);
    }
  });

  it('every required column is a real DDL column', () => {
    for (const [table, cols] of Object.entries(FLYER_REQUIRED_COLUMNS)) for (const c of cols) expect(ddlColumns(table)).toContain(c);
  });
});

describe('ensureFlyerJobSchema', () => {
  /** A fake database: remembers what was created and answers the postcondition from it. */
  function fakeDb(opts: { failOn?: RegExp; dropColumn?: string } = {}) {
    const ran: string[] = [];
    const query = async (sql: string, o?: { replacements?: Record<string, unknown> }): Promise<unknown> => {
      if (opts.failOn?.test(sql)) throw new Error('boom');
      if (sql.startsWith('SELECT column_name')) {
        const t = String(o?.replacements?.table);
        return [ddlColumns(t).filter((c) => c !== opts.dropColumn).map((column_name) => ({ column_name })), null];
      }
      if (sql.startsWith('SELECT indexname')) {
        return [FLYER_REQUIRED_INDEXES.filter((i) => ran.some((s) => s.includes(i))).map((indexname) => ({ indexname })), null];
      }
      ran.push(sql);
      return [[], null];
    };
    return { query, ran };
  }

  it('runs every statement and reports ok; a second run runs the same statements and is still ok', async () => {
    const db = fakeDb();
    expect(await ensureFlyerJobSchema(db.query)).toEqual({ ok: true, missing: [], missingIndexes: [] });
    expect(db.ran).toEqual([...FLYER_JOB_SCHEMA_STATEMENTS]);
    expect(await ensureFlyerJobSchema(db.query)).toEqual({ ok: true, missing: [], missingIndexes: [] });
  });

  it('a failing index statement is skipped, logged, and reported as a missing index (never throws)', async () => {
    const db = fakeDb({ failOn: /uq_flyer_drops_one_counted/ });
    const res = await ensureFlyerJobSchema(db.query);
    expect(res.ok).toBe(false);
    expect(res.missingIndexes).toEqual(['uq_flyer_drops_one_counted']);
    expect(spies[1].mock.calls.map((c) => String(c[0])).join('\n')).toMatch(/"error_class":"SchemaStatementFailed"/);
  });

  it('reports a missing column as a SchemaInvariantViolation', async () => {
    const res = await ensureFlyerJobSchema(fakeDb({ dropColumn: 'photo_ref' }).query);
    expect(res.missing).toEqual([{ table: 'flyer_drops', columns: ['photo_ref'] }]);
    expect(spies[2].mock.calls.map((c) => String(c[0])).join('\n')).toMatch(/SchemaInvariantViolation/);
  });

  it('a postcondition that cannot be read is not ok', async () => {
    const res = await ensureFlyerJobSchema(fakeDb({ failOn: /^SELECT/ }).query);
    expect(res.ok).toBe(false);
  });
});

describe('boot wiring', () => {
  it('server.ts imports the ensure and calls it once, after the Synapse Connect schema', () => {
    expect(SERVER).toContain("import { ensureFlyerJobSchema } from './db/ensureFlyerJobSchema';");
    expect(SERVER.split('await ensureFlyerJobSchema()').length - 1).toBe(1);
    expect(SERVER.indexOf('await ensureFlyerJobSchema()')).toBeGreaterThan(SERVER.indexOf('await ensureSynapseConnectSchema()'));
  });
});
