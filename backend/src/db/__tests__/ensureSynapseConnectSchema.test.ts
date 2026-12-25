import fs from 'fs';
import path from 'path';
import {
  CAPTURE_METHODS,
  CONTACT_STATUSES,
  FIELD_SOURCE_KINDS,
  REQUIRED_COLUMNS,
  REQUIRED_INDEXES,
  SYNAPSE_CONNECT_SCHEMA_STATEMENTS,
  ensureSynapseConnectSchema,
} from '../ensureSynapseConnectSchema';
import { ConnectCard, ConnectContact, ConnectSession, FieldLeadSource } from '../../models/synapseConnectModels';

/**
 * SC1.1: DDL and model parity for the four Synapse Connect tables, idempotency of the boot ensure, the postcondition,
 * the boot wiring and the migration file. Column lists are written out literally (never derived from the model, which
 * would only prove the code equals itself) and compared as sets against both the DDL and the Sequelize model.
 */
const DDL = SYNAPSE_CONNECT_SCHEMA_STATEMENTS.join('\n');
const MIGRATION = fs.readFileSync(path.join(__dirname, '..', '..', 'seeds', 'migrations', 'add_synapse_connect_tables.sql'), 'utf8');
const SERVER = fs.readFileSync(path.join(__dirname, '..', '..', 'server.ts'), 'utf8');

function tableBody(table: string): string {
  const start = DDL.indexOf(`CREATE TABLE IF NOT EXISTS ${table} (`);
  expect(start).toBeGreaterThanOrEqual(0);
  return DDL.slice(start, DDL.indexOf('\n   )', start));
}
const ddlColumns = (table: string): string[] => [...tableBody(table).matchAll(/^\s+([a-z_]+)\s+[A-Z]/gm)].map((m) => m[1]);
const columnLine = (table: string, col: string): string =>
  tableBody(table).split('\n').find((l) => new RegExp(`^\\s+${col}\\s`).test(l)) || '';

const SOURCES = ['id', 'slug', 'code', 'name', 'kind', 'city', 'area', 'starts_on', 'ends_on', 'audience', 'primary_objective',
  'secondary_objective', 'follow_up_preference', 'lead_source_id', 'brand_event_id', 'is_default', 'is_active', 'created_by',
  'created_at', 'updated_at'];
const SESSIONS = ['id', 'field_lead_source_id', 'visitor_id', 'correlation_id', 'answer_text', 'profile', 'opportunities',
  'selected_key', 'inputs', 'analyzer', 'model_calls', 'lead_id', 'blueprint_token', 'blueprint_expires_at', 'handoff_ref',
  'handoff_expires_at', 'created_at', 'updated_at'];
const CONTACTS = ['id', 'capture_id', 'field_lead_source_id', 'session_id', 'capture_method', 'correlation_id', 'name', 'title',
  'company', 'email', 'phone', 'website', 'linkedin_url', 'industry_id', 'city', 'extraction', 'private_note', 'status', 'lead_id',
  'lead_refused_reason', 'duplicate_of', 'interests', 'fit', 'priority_score', 'priority_reasons', 'photo_path', 'audio_path',
  'transcript_confirmed_at', 'prepare_claimed_at', 'prepare_attempts', 'prepare_error', 'created_by', 'created_at', 'updated_at'];
const CARDS = ['id', 'contact_id', 'token', 'greeting', 'met_at', 'opportunities', 'more_ways', 'research', 'followup_subject',
  'followup_body', 'revision', 'approved_revision', 'approved_by', 'approved_at', 'send_claim', 'sent_at', 'send_error', 'expires_at',
  'share_engagement', 'first_opened_at', 'last_opened_at', 'created_at', 'updated_at'];

const TABLES: Array<[string, string[], { getAttributes(): Record<string, { field?: string }>; getTableName(): unknown }]> = [
  ['field_lead_sources', SOURCES, FieldLeadSource],
  ['connect_sessions', SESSIONS, ConnectSession],
  ['connect_contacts', CONTACTS, ConnectContact],
  ['connect_cards', CARDS, ConnectCard],
];

const sorted = (a: string[]): string[] => [...a].sort();

describe('Synapse Connect DDL and model parity', () => {
  it.each(TABLES)('%s: DDL columns equal the literal list', (table, cols) => {
    expect(sorted(ddlColumns(table))).toEqual(sorted(cols));
  });

  it.each(TABLES)('%s: model attributes map to exactly the literal list', (table, cols, model) => {
    expect(model.getTableName()).toBe(table);
    const fields = Object.values(model.getAttributes()).map((a) => a.field as string);
    expect(sorted(fields)).toEqual(sorted(cols));
  });

  it('every REQUIRED_COLUMNS entry is a real DDL column', () => {
    for (const [table, required] of Object.entries(REQUIRED_COLUMNS)) {
      const cols = ddlColumns(table);
      for (const c of required) expect(cols).toContain(c);
    }
  });

  it('brand_event_id is nullable with no foreign key, and unique where set', () => {
    const line = columnLine('field_lead_sources', 'brand_event_id');
    expect(line).toMatch(/brand_event_id UUID/);
    expect(line).not.toMatch(/NOT NULL|REFERENCES/);
    expect(DDL).toMatch(/uq_field_lead_sources_brand_event ON field_lead_sources \(brand_event_id\) WHERE brand_event_id IS NOT NULL/);
    expect(FieldLeadSource.getAttributes().brand_event_id.allowNull).not.toBe(false);
  });

  it('check constraints list exactly the exported enums', () => {
    const inList = (vals: readonly string[]): string => `(${vals.map((v) => `'${v}'`).join(', ')})`;
    expect(columnLine('field_lead_sources', 'kind')).toContain(inList(FIELD_SOURCE_KINDS));
    expect(columnLine('connect_contacts', 'capture_method')).toContain(inList(CAPTURE_METHODS));
    expect(columnLine('connect_contacts', 'status')).toContain(inList(CONTACT_STATUSES));
  });

  it('foreign keys point only inside the four Synapse Connect tables', () => {
    const refs = [...DDL.matchAll(/REFERENCES (\w+)/g)].map((m) => m[1]);
    expect(refs.length).toBeGreaterThan(0);
    for (const r of refs) expect(['field_lead_sources', 'connect_sessions', 'connect_contacts', 'connect_cards']).toContain(r);
  });
});

describe('Synapse Connect schema is additive and idempotent', () => {
  it('every statement is CREATE ... IF NOT EXISTS; nothing alters or drops', () => {
    for (const sql of SYNAPSE_CONNECT_SCHEMA_STATEMENTS) {
      expect(sql).toMatch(/^CREATE (TABLE|UNIQUE INDEX|INDEX) IF NOT EXISTS /);
      expect(sql.replace(/ON DELETE (CASCADE|SET NULL)/g, '')).not.toMatch(/\b(ALTER|DROP|TRUNCATE|DELETE|UPDATE)\b/);
    }
  });

  it('REQUIRED_INDEXES equals every unique index the statements create (the idempotency keys)', () => {
    expect(sorted([...REQUIRED_INDEXES])).toEqual(sorted([
      'uq_field_lead_sources_slug', 'uq_field_lead_sources_code', 'uq_field_lead_sources_one_default',
      'uq_field_lead_sources_one_active', 'uq_field_lead_sources_brand_event', 'uq_connect_sessions_blueprint_token',
      'uq_connect_sessions_handoff_ref', 'uq_connect_contacts_capture_id', 'uq_connect_contacts_source_email',
      'uq_connect_cards_token', 'uq_connect_cards_contact',
    ]));
  });

  /** A fake Postgres that remembers created tables and indexes, so a second run must change nothing. */
  function fakeDb(opts: { failIndex?: string } = {}) {
    const tables = new Map<string, string[]>();
    const indexes = new Set<string>();
    const executed: string[] = [];
    const query = jest.fn(async (sql: string, o?: { replacements?: Record<string, unknown> }) => {
      if (sql.startsWith('CREATE TABLE IF NOT EXISTS')) {
        executed.push(sql);
        const table = /CREATE TABLE IF NOT EXISTS (\w+)/.exec(sql)![1];
        if (!tables.has(table)) tables.set(table, ddlColumns(table));
        return [[], 0];
      }
      if (/^CREATE (UNIQUE )?INDEX IF NOT EXISTS/.test(sql)) {
        executed.push(sql);
        const name = /IF NOT EXISTS (\w+)/.exec(sql)![1];
        if (name === opts.failIndex) throw new Error('could not create unique index: duplicate key');
        indexes.add(name);
        return [[], 0];
      }
      if (sql.includes('information_schema.columns')) {
        const table = o!.replacements!.table as string;
        return [(tables.get(table) || []).map((column_name) => ({ column_name })), 0];
      }
      if (sql.includes('pg_indexes')) {
        const names = o!.replacements!.names as string[];
        return [names.filter((n) => indexes.has(n)).map((indexname) => ({ indexname })), 0];
      }
      throw new Error(`unexpected SQL: ${sql.slice(0, 60)}`);
    });
    return { query, tables, indexes, executed };
  }

  let logSpy: jest.SpyInstance;
  let warnSpy: jest.SpyInstance;
  let errSpy: jest.SpyInstance;
  beforeEach(() => {
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => { logSpy.mockRestore(); warnSpy.mockRestore(); errSpy.mockRestore(); });

  it('runs twice with the same end state and reports ok both times', async () => {
    const db = fakeDb();
    const first = await ensureSynapseConnectSchema(db.query);
    const snapshot = { tables: [...db.tables.keys()].sort(), indexes: [...db.indexes].sort() };
    const second = await ensureSynapseConnectSchema(db.query);
    expect(first).toEqual({ ok: true, missing: [], missingIndexes: [] });
    expect(second).toEqual(first);
    expect({ tables: [...db.tables.keys()].sort(), indexes: [...db.indexes].sort() }).toEqual(snapshot);
    expect(snapshot.tables).toEqual(['connect_cards', 'connect_contacts', 'connect_sessions', 'field_lead_sources']);
    expect(db.executed).toHaveLength(SYNAPSE_CONNECT_SCHEMA_STATEMENTS.length * 2);
    expect(errSpy).not.toHaveBeenCalled();
  });

  it('a unique index that cannot be created is a structured SchemaInvariantViolation, not a silent pass', async () => {
    const db = fakeDb({ failIndex: 'uq_connect_contacts_capture_id' });
    const res = await ensureSynapseConnectSchema(db.query);
    expect(res.ok).toBe(false);
    expect(res.missingIndexes).toEqual(['uq_connect_contacts_capture_id']);
    const violation = errSpy.mock.calls.map((c) => JSON.parse(c[0] as string)).find((l) => l.event === 'SchemaInvariantViolation');
    expect(violation).toMatchObject({ level: 'error', service: 'synapse-connect', error_class: 'SchemaInvariantViolation' });
    expect(warnSpy.mock.calls.map((c) => JSON.parse(c[0] as string).error_class)).toContain('SchemaStatementFailed');
  });

  it('a missing column is reported per table', async () => {
    const db = fakeDb();
    await ensureSynapseConnectSchema(db.query);
    db.tables.set('connect_cards', ddlColumns('connect_cards').filter((c) => c !== 'send_claim'));
    const res = await ensureSynapseConnectSchema(db.query);
    expect(res.ok).toBe(false);
    expect(res.missing).toEqual([{ table: 'connect_cards', columns: ['send_claim'] }]);
  });

  it('a failing verification query degrades to a warning and never throws', async () => {
    const query = jest.fn(async (sql: string) => {
      if (sql.startsWith('SELECT')) throw new Error('connection terminated');
      return [[], 0];
    });
    await expect(ensureSynapseConnectSchema(query)).resolves.toMatchObject({ ok: true });
    expect(warnSpy.mock.calls.map((c) => JSON.parse(c[0] as string).error_class)).toContain('SchemaVerificationFailed');
  });
});

describe('Synapse Connect boot wiring and migration file', () => {
  it('server.ts awaits ensureSynapseConnectSchema at boot', () => {
    expect(SERVER).toMatch(/import \{ ensureSynapseConnectSchema \} from '\.\/db\/ensureSynapseConnectSchema';/);
    expect(SERVER).toMatch(/await ensureSynapseConnectSchema\(\);/);
  });

  it('the migration holds every statement, inside one transaction', () => {
    for (const sql of SYNAPSE_CONNECT_SCHEMA_STATEMENTS) expect(MIGRATION).toContain(`${sql};`);
    expect(MIGRATION.indexOf('BEGIN;')).toBeLessThan(MIGRATION.indexOf('CREATE TABLE'));
    expect(MIGRATION.trimEnd().endsWith('COMMIT;')).toBe(true);
    expect(MIGRATION).not.toMatch(/\b(ALTER|DROP|TRUNCATE)\b/);
  });
});
