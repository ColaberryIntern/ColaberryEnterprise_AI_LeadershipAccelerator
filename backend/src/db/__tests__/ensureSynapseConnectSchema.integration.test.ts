/**
 * SC2.5 migration safety: ensureSynapseConnectSchema against real Postgres, run twice and run concurrently, with no
 * change between runs. "No change" means the same columns (name, type, nullability), the same indexes and the same
 * seeded rows, ids included, so a second boot neither alters a table nor duplicates or replaces a seed.
 *
 * lead_sources and entry_points belong to other ensure steps (ensureIngestionSchema, ensureMultiTenantSchema); they are
 * hand-written here with only the columns and unique keys the seed uses, which is the production shape for those keys.
 *
 * Running it: CI's integration tier (scripts/ci/runIntegrationSuites.js) gives this suite its own database. Locally:
 *   docker run --rm -d --name pg-sc-schema -p 55452:5432 -e POSTGRES_PASSWORD=pw postgres:16-alpine
 *   DATABASE_URL=postgres://postgres:pw@localhost:55452/postgres npx jest ensureSynapseConnectSchema.integration
 *   docker rm -f pg-sc-schema
 * With no DATABASE_URL the database part SKIPS and says so. Never point it at production: it creates tables.
 */
import { SYNAPSE_CONNECT_SCHEMA_STATEMENTS } from '../ensureSynapseConnectSchema';
import { ENTRY_POINTS } from '../synapseConnectSeeds';

jest.setTimeout(120_000);

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
const OWN_TABLES = ['field_lead_sources', 'connect_sessions', 'connect_contacts', 'connect_cards', 'connect_events', 'enterprise_intake_drafts', 'solution_packs', 'solution_pack_demos', 'solution_pack_calls'];
const ALL_TABLES = [...OWN_TABLES, 'lead_sources', 'entry_points'];

if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[ensureSynapseConnectSchema.integration] database part SKIPPED: no DATABASE_URL. It is NOT evidence the schema is idempotent unless it ran.');
}

describe('the Synapse Connect schema only adds', () => {
  it('every statement is CREATE TABLE / CREATE [UNIQUE] INDEX IF NOT EXISTS, or an add-only column, on its own tables', () => {
    for (const sql of SYNAPSE_CONNECT_SCHEMA_STATEMENTS) {
      // SC8.3: a nullable column added if absent, on one of these tables, and nothing else.
      // Card performance: or a BOOLEAN / INTEGER column NOT NULL with a constant default (metadata-only in Postgres 11+).
      const add = /^ALTER TABLE (\w+) ADD COLUMN IF NOT EXISTS \w+ (?:[A-Z]+(\(\d+\))?|BOOLEAN NOT NULL DEFAULT (true|false)|INTEGER NOT NULL DEFAULT \d+)$/.exec(sql.trim());
      if (add) { expect(OWN_TABLES).toContain(add[1]); continue; }
      expect(sql.trim()).toMatch(/^CREATE (TABLE|(UNIQUE )?INDEX) IF NOT EXISTS /);
      // A second statement hidden after a semicolon, or any statement that changes what exists. ("ON DELETE SET NULL"
      // inside a foreign key is part of CREATE TABLE, so only statement-leading verbs count.)
      expect(sql.replace(/;\s*$/, '')).not.toContain(';');
      expect(sql).not.toMatch(/(^|;)\s*(ALTER|DROP|TRUNCATE|DELETE|UPDATE|INSERT)\b/i);
      const target = /^CREATE TABLE IF NOT EXISTS (\w+)/.exec(sql.trim())?.[1] ?? /\bON (\w+)\s*\(/.exec(sql)?.[1];
      expect(OWN_TABLES).toContain(target);
    }
  });
});

describeIfDb('ensureSynapseConnectSchema against real Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let ensure: typeof import('../ensureSynapseConnectSchema').ensureSynapseConnectSchema;

  const q = async <T>(sql: string, replacements: Record<string, unknown> = {}): Promise<T[]> =>
    ((await sequelize.query(sql, { replacements })) as [T[], unknown])[0];

  async function snapshot(): Promise<Record<string, unknown>> {
    return {
      columns: await q(
        `SELECT table_name, column_name, data_type, is_nullable, column_default FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name IN (:t) ORDER BY table_name, column_name`, { t: ALL_TABLES }),
      indexes: await q(`SELECT tablename, indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename IN (:t) ORDER BY indexname`, { t: ALL_TABLES }),
      registry: await q(`SELECT id, slug, source_type, is_active FROM lead_sources ORDER BY slug`),
      entries: await q(`SELECT id, source_id, slug, entry_type, is_active FROM entry_points ORDER BY slug`),
      fieldSources: await q(`SELECT id, slug, code, kind, is_default, is_active, lead_source_id FROM field_lead_sources ORDER BY slug`),
      sessions: await q(`SELECT COUNT(*)::int AS n FROM connect_sessions`),
    };
  }

  beforeAll(async () => {
    ({ sequelize } = await import('../../config/database'));
    ({ ensureSynapseConnectSchema: ensure } = await import('../ensureSynapseConnectSchema'));
    await sequelize.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
    await sequelize.query(`CREATE TABLE IF NOT EXISTS lead_sources (
      id UUID PRIMARY KEY, slug VARCHAR(120) NOT NULL UNIQUE, name VARCHAR(200) NOT NULL, domain VARCHAR(200),
      source_type VARCHAR(40), is_active BOOLEAN NOT NULL DEFAULT true, created_at TIMESTAMPTZ NOT NULL, updated_at TIMESTAMPTZ NOT NULL)`);
    await sequelize.query(`CREATE TABLE IF NOT EXISTS entry_points (
      id UUID PRIMARY KEY, source_id UUID NOT NULL REFERENCES lead_sources(id), slug VARCHAR(120) NOT NULL, name VARCHAR(200) NOT NULL,
      entry_type VARCHAR(40), is_active BOOLEAN NOT NULL DEFAULT true, created_at TIMESTAMPTZ NOT NULL, updated_at TIMESTAMPTZ NOT NULL,
      UNIQUE (source_id, slug))`);
  });

  afterAll(async () => { await sequelize?.close(); });

  it('first run creates the five tables, every required index and the seeds', async () => {
    const result = await ensure();
    expect(result).toEqual({ ok: true, missing: [], missingIndexes: [], missingSeeds: [] });
    const snap = await snapshot();
    // Inactive (SC2.5 audit): the public registry ingest keeps refusing source=synapse-connect; only the bridge writes card leads.
    expect(snap.registry).toEqual([expect.objectContaining({ slug: 'synapse-connect', source_type: 'field', is_active: false })]);
    // Every seeded entry point (six since SC8.3 added card_signup), each inactive with the registry row.
    const entries = snap.entries as Array<{ slug: string; is_active: boolean }>;
    expect(entries.map((e) => e.slug)).toEqual(ENTRY_POINTS.map((e) => e.slug).sort());
    expect(entries.every((e) => e.is_active === false)).toBe(true);
    expect(snap.fieldSources).toEqual([
      expect.objectContaining({ slug: 'email-signature', code: 'sig', is_default: false, is_active: true }),
      expect.objectContaining({ slug: 'linkedin', code: 'li', kind: 'standing', is_default: false, is_active: true }),
      expect.objectContaining({ slug: 'printed-card', code: 'card', is_default: true }),
    ]);
    expect(snap.sessions).toEqual([{ n: 0 }]);
  });

  it('a second run changes nothing: columns, indexes and seeded rows (ids included) are identical', async () => {
    const before = await snapshot();
    const result = await ensure();
    expect(result.ok).toBe(true);
    expect(await snapshot()).toEqual(before);
  });

  it('two boots racing still leave exactly one registry row, every entry point once and one default source', async () => {
    const before = await snapshot();
    const [a, b] = await Promise.all([ensure(), ensure()]);
    expect(a.ok && b.ok).toBe(true);
    expect(await snapshot()).toEqual(before);
  });
});
