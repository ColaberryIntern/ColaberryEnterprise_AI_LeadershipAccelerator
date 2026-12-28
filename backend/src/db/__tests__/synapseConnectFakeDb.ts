import { SYNAPSE_CONNECT_SCHEMA_STATEMENTS } from '../ensureSynapseConnectSchema';

/**
 * A fake Postgres for the Synapse Connect ensure and seeds (SC1.1, SC1.1a). It remembers created tables and indexes,
 * and holds lead_sources, entry_points and field_lead_sources rows with the same unique keys the real DDL has, so an
 * insert that would conflict is skipped exactly as ON CONFLICT DO NOTHING skips it. An insert whose SQL lacks the
 * expected ON CONFLICT clause throws, the way a real unique violation would.
 */
const DDL = SYNAPSE_CONNECT_SCHEMA_STATEMENTS.join('\n');

export function ddlColumns(table: string): string[] {
  const start = DDL.indexOf(`CREATE TABLE IF NOT EXISTS ${table} (`);
  if (start < 0) throw new Error(`no DDL for ${table}`);
  const body = DDL.slice(start, DDL.indexOf('\n   )', start));
  return [...body.matchAll(/^\s+([a-z_]+)\s+[A-Z]/gm)].map((m) => m[1]);
}

type Row = Record<string, unknown>;
type Opts = { replacements?: Record<string, unknown> };

export interface FakeDbOptions {
  failIndex?: string;
  /** Statement prefixes (after trimming) that throw, to simulate a failing seed step. */
  failSeed?: 'lead_sources' | 'entry_points' | 'field_lead_sources';
}

export function fakeDb(opts: FakeDbOptions = {}) {
  const tables = new Map<string, string[]>();
  const indexes = new Set<string>();
  const executed: string[] = [];
  const leadSources: Row[] = [];
  const entryPoints: Row[] = [];
  const fieldSources: Row[] = [];
  let ids = 0;
  /** The boolean literals in an INSERT's VALUES list, in order, so the fake stores what the SQL actually says. */
  const bools = (sql: string): boolean[] => {
    const values = /VALUES \((.*)\)\s*$/m.exec(sql)?.[1] || '';
    return values.split(',').map((v) => v.trim()).filter((v) => v === 'true' || v === 'false').map((v) => v === 'true');
  };
  const uuid = (): string => `00000000-0000-4000-8000-${String(++ids).padStart(12, '0')}`;

  const insert = (table: Row[], row: Row, keys: string[][], sql: string, conflictClause: RegExp): void => {
    const clash = keys.some((k) => table.some((r) => k.every((c) => r[c] !== undefined && r[c] !== null && r[c] === row[c])));
    if (!clash) { table.push(row); return; }
    if (!conflictClause.test(sql)) throw new Error('duplicate key value violates unique constraint');
  };

  const query = jest.fn(async (sql: string, o?: Opts) => {
    const r = o?.replacements || {};
    if (sql.startsWith('CREATE TABLE IF NOT EXISTS')) {
      executed.push(sql);
      const table = /CREATE TABLE IF NOT EXISTS (\w+)/.exec(sql)![1];
      if (!tables.has(table)) tables.set(table, ddlColumns(table));
      return [[], 0];
    }
    // SC8.3: add-only columns. Postgres answers "column already exists, skipping" (a notice) when it is present.
    if (sql.startsWith('ALTER TABLE')) {
      executed.push(sql);
      const m = /^ALTER TABLE (\w+) ADD COLUMN IF NOT EXISTS (\w+) /.exec(sql);
      if (!m) throw new Error(`fake db: unsupported ALTER: ${sql}`);
      const cols = tables.get(m[1]);
      if (!cols) throw new Error(`relation "${m[1]}" does not exist`);
      if (!cols.includes(m[2])) cols.push(m[2]);
      return [[], 0];
    }
    if (/^CREATE (UNIQUE )?INDEX IF NOT EXISTS/.test(sql)) {
      executed.push(sql);
      const name = /IF NOT EXISTS (\w+)/.exec(sql)![1];
      if (name === opts.failIndex) throw new Error('could not create unique index: duplicate key');
      indexes.add(name);
      return [[], 0];
    }
    if (sql.startsWith('INSERT INTO lead_sources')) {
      if (opts.failSeed === 'lead_sources') throw new Error('column "source_type" does not exist');
      insert(leadSources, { id: uuid(), slug: r.slug, name: r.name, domain: r.domain, source_type: r.source_type, is_active: bools(sql)[0] },
        [['slug']], sql, /ON CONFLICT \(slug\) DO NOTHING/);
      return [[], 0];
    }
    if (sql.startsWith('SELECT id FROM lead_sources')) return [leadSources.filter((x) => x.slug === r.slug).map((x) => ({ id: x.id })), 0];
    if (sql.startsWith('INSERT INTO entry_points')) {
      if (opts.failSeed === 'entry_points') throw new Error('relation "entry_points" does not exist');
      insert(entryPoints, { id: uuid(), source_id: r.source_id, slug: r.slug, name: r.name, entry_type: r.entry_type, is_active: bools(sql)[0] },
        [['source_id', 'slug']], sql, /ON CONFLICT \(source_id, slug\) DO NOTHING/);
      return [[], 0];
    }
    if (sql.startsWith('INSERT INTO field_lead_sources')) {
      if (opts.failSeed === 'field_lead_sources') throw new Error('relation "field_lead_sources" does not exist');
      const [isDefault, isActive] = bools(sql);
      insert(fieldSources, { id: uuid(), slug: r.slug, code: r.code, name: r.name, kind: r.kind, lead_source_id: r.lead_source_id, is_default: isDefault, is_active: isActive },
        [['slug'], ['code'], ...(isDefault ? [['is_default']] : [])], sql, /ON CONFLICT DO NOTHING/);
      return [[], 0];
    }
    if (sql.startsWith('SELECT slug FROM entry_points')) return [entryPoints.filter((x) => x.source_id === r.source_id).map((x) => ({ slug: x.slug })), 0];
    if (sql.startsWith('SELECT id FROM field_lead_sources WHERE slug')) {
      return [fieldSources.filter((x) => x.slug === r.slug && x.code === r.code && x.is_active === true).map((x) => ({ id: x.id })), 0];
    }
    if (sql.startsWith('SELECT COUNT(*)::int AS n FROM field_lead_sources')) return [[{ n: fieldSources.filter((x) => x.is_default).length }], 0];
    if (sql.includes('information_schema.columns')) {
      return [(tables.get(r.table as string) || []).map((column_name) => ({ column_name })), 0];
    }
    if (sql.includes('pg_indexes')) {
      return [(r.names as string[]).filter((n) => indexes.has(n)).map((indexname) => ({ indexname })), 0];
    }
    throw new Error(`unexpected SQL: ${sql.slice(0, 60)}`);
  });
  return { query, tables, indexes, executed, leadSources, entryPoints, fieldSources };
}
