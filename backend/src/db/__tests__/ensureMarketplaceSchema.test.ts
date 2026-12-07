import { MARKETPLACE_STATEMENTS, MARKETPLACE_TABLES, MARKETPLACE_TABLES_PRESENT_SQL } from '../ensureMarketplaceSchema';
import { modelsByTable, modelColumnNames, parseCreatedTables } from './schemaParityHelpers';
import { activeBootCall, serverSourceText } from './helpers/bootCalls';
// Register the models so sequelize.models knows them (Model.init needs no DB connection).
import '../../models/MarketplaceOpportunity';
import '../../models/MarketplaceQuery';
import '../../models/MarketplaceOpportunityEvent';
import '../../models/MarketplaceProposalDraft';
import '../../models/MarketplaceBuildLadder';

/**
 * Marketplace Intake store (MK1.2, CC-20261206-ab28): DDL <-> model parity, additive-only shape, the dedupe key,
 * the never-throw boot behavior, and the boot registration itself.
 */
describe('ensureMarketplaceSchema: DDL and models agree', () => {
  const created = parseCreatedTables(MARKETPLACE_STATEMENTS);

  it('creates exactly the marketplace tables (three in MK1.2, plus proposal drafts in MK2.4)', () => {
    expect(created.map((c) => c.table).sort()).toEqual([...MARKETPLACE_TABLES].sort());
  });

  it('one build ladder spec per opportunity (MK3.2: a resumed write reuses it, never asks the model again)', () => {
    const ladders = MARKETPLACE_STATEMENTS.find((s) => s.includes('TABLE IF NOT EXISTS marketplace_build_ladders'));
    expect(ladders).toMatch(/UNIQUE\s*\(opportunity_id\)/);
  });

  it('proposal draft versions are unique per opportunity (a redraft is a new version, never a reuse)', () => {
    const drafts = MARKETPLACE_STATEMENTS.find((s) => s.includes('TABLE IF NOT EXISTS marketplace_proposal_drafts'));
    expect(drafts).toMatch(/UNIQUE\s*\(opportunity_id,\s*version\)/);
  });

  it('every created column is a model attribute, and every model attribute is created', () => {
    const byTable = modelsByTable();
    const missing: string[] = []; const extra: string[] = [];
    for (const { table, columns } of created) {
      const model = byTable[table];
      expect(model).toBeDefined();
      const mapped = modelColumnNames(model);
      for (const c of columns) if (!mapped.has(c)) missing.push(`${table}.${c}`);
      const ddl = new Set(columns);
      for (const f of mapped) if (!ddl.has(f)) extra.push(`${table}.${f}`);
    }
    expect({ missing, extra }).toEqual({ missing: [], extra: [] });
  });

  it('is additive only: CREATE ... IF NOT EXISTS, no ALTER/DROP, no FK into an existing table', () => {
    const joined = MARKETPLACE_STATEMENTS.join('\n').toUpperCase();
    expect(joined).not.toMatch(/\bALTER\b|\bDROP\b|RENAME|TRUNCATE|DELETE\s+FROM|REFERENCES/);
    for (const s of MARKETPLACE_STATEMENTS) expect(s.toUpperCase()).toMatch(/^\s*CREATE (TABLE|INDEX) IF NOT EXISTS/);
  });

  it('the post-check casts information_schema identifiers to text (sql_identifier rows read as missing otherwise)', () => {
    expect(MARKETPLACE_TABLES_PRESENT_SQL).toMatch(/SELECT table_name::text AS table_name/);
    expect(MARKETPLACE_TABLES_PRESENT_SQL).toMatch(/table_name::text = ANY\(\$1::text\[\]\)/);
  });
  it('carries the dedupe key UNIQUE (source, source_job_id)', () => {
    expect(MARKETPLACE_STATEMENTS[0]).toMatch(/UNIQUE\s*\(source,\s*source_job_id\)/);
  });

  it('carries the spec 3.2 event key UNIQUE (opportunity_id, transition_key)', () => {
    const events = MARKETPLACE_STATEMENTS.find((s) => s.includes('TABLE IF NOT EXISTS marketplace_opportunity_events'));
    expect(events).toMatch(/UNIQUE\s*\(opportunity_id,\s*transition_key\)/);
  });
});

describe('ensureMarketplaceSchema: boot behavior', () => {
  beforeEach(() => { jest.resetModules(); });
  afterEach(() => { jest.restoreAllMocks(); });

  async function load(query: jest.Mock) {
    jest.doMock('../../config/database', () => ({ sequelize: { query } }));
    return import('../ensureMarketplaceSchema');
  }

  it('runs every statement and returns true when all three tables exist', async () => {
    const query = jest.fn(async (sql: string) =>
      (sql.includes('information_schema') ? [MARKETPLACE_TABLES.map((t) => ({ table_name: t }))] : [[]]));
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const mod = await load(query);
    await expect(mod.ensureMarketplaceSchema()).resolves.toBe(true);
    expect(query).toHaveBeenCalledTimes(MARKETPLACE_STATEMENTS.length + 1);
  });

  it('never throws: a failing statement is logged and the missing table is named', async () => {
    const query = jest.fn(async (sql: string) => {
      if (sql.includes('information_schema')) return [[{ table_name: 'marketplace_queries' }]];
      if (sql.includes('marketplace_opportunities (')) throw new Error('permission denied');
      return [[]];
    });
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const mod = await load(query);
    await expect(mod.ensureMarketplaceSchema()).resolves.toBe(false);
    expect(warn.mock.calls.some(([l]) => String(l).includes('marketplace_schema_stmt_failed'))).toBe(true);
    const violation = error.mock.calls.map(([l]) => String(l)).find((l) => l.includes('SchemaInvariantViolation'));
    expect(violation).toContain('table marketplace_opportunities missing');
    expect(violation).toContain('table marketplace_opportunity_events missing');
  });

  it('introspection failure returns false instead of throwing', async () => {
    const query = jest.fn(async (sql: string) => { if (sql.includes('information_schema')) throw new Error('down'); return [[]]; });
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const mod = await load(query);
    await expect(mod.assertMarketplaceSchema()).resolves.toBe(false);
  });
});

describe('ensureMarketplaceSchema: boot registration', () => {
  it('POSITIVE CONTROL: the helper sees a known boot call', () => {
    expect(activeBootCall('await ensureServiceOfferingSchema()')).toBeGreaterThan(-1);
  });

  it('is called (active, not commented) before app.listen', () => {
    const at = activeBootCall('await ensureMarketplaceSchema()');
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(serverSourceText().indexOf('app.listen('));
  });
});
