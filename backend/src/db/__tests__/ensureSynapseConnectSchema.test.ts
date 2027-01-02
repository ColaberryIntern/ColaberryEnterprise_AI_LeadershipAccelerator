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
import { ConnectCard, ConnectContact, ConnectEvent, ConnectSession, EnterpriseIntakeDraft, FieldLeadSource } from '../../models/synapseConnectModels';
import { SolutionPack, SolutionPackDemo } from '../../models/solutionPackModel';
import { ddlColumns as fakeDdlColumns, fakeDb } from './synapseConnectFakeDb';

/**
 * SC1.1 (SC8.2 adds connect_events): DDL and model parity for the five Synapse Connect tables, idempotency of the boot ensure, the postcondition,
 * the boot wiring and the migration file. Column lists are written out literally (never derived from the model, which
 * would only prove the code equals itself) and compared as sets against both the DDL and the Sequelize model.
 */
const DDL = SYNAPSE_CONNECT_SCHEMA_STATEMENTS.join('\n');
// Line endings normalized: the repo stores LF, but a Windows checkout (core.autocrlf) can hand this file over as CRLF.
const MIGRATION = fs.readFileSync(path.join(__dirname, '..', '..', 'seeds', 'migrations', 'add_synapse_connect_tables.sql'), 'utf8').replace(/\r\n/g, '\n');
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
  'cost_cents', 'solution_pack_id', 'referral_profile_id', 'created_at', 'updated_at'];
const SESSIONS = ['id', 'field_lead_source_id', 'visitor_id', 'correlation_id', 'answer_text', 'profile', 'opportunities',
  'selected_key', 'inputs', 'analyzer', 'model_calls', 'lead_id', 'blueprint_token', 'blueprint_expires_at', 'handoff_ref',
  'handoff_expires_at', 'signup_email', 'enrollment_id', 'is_internal', 'visit_count', 'last_seen_at', 'is_scanner', 'client_key', 'created_at', 'updated_at'];
const CONTACTS = ['id', 'capture_id', 'field_lead_source_id', 'session_id', 'capture_method', 'correlation_id', 'name', 'title',
  'company', 'email', 'phone', 'website', 'linkedin_url', 'industry_id', 'city', 'extraction', 'private_note', 'status', 'lead_id',
  'lead_refused_reason', 'duplicate_of', 'interests', 'fit', 'priority_score', 'priority_reasons', 'photo_path', 'audio_path',
  'transcript_confirmed_at', 'prepare_claimed_at', 'prepare_attempts', 'prepare_error', 'created_by', 'created_at', 'updated_at'];
const CARDS = ['id', 'contact_id', 'token', 'greeting', 'met_at', 'opportunities', 'more_ways', 'research', 'recipient', 'content_hash', 'followup_subject',
  'followup_body', 'revision', 'approved_revision', 'approved_by', 'approved_at', 'send_claim', 'sent_at', 'send_error', 'expires_at',
  'share_engagement', 'first_opened_at', 'last_opened_at', 'created_at', 'updated_at'];
const EVENTS = ['id', 'session_id', 'seq', 'name', 'target', 'correlation_id', 'created_at'];
const DRAFTS = ['id', 'enrollment_id', 'org_id', 'lead_id', 'answers', 'source_session_id', 'promoted_intake_id', 'promoting_at',
  'promote_attempts', 'created_at', 'updated_at'];
const PACKS = ['id', 'slug', 'industry', 'status', 'content', 'created_at', 'updated_at'];
const PACK_DEMOS = ['id', 'session_id', 'pack_slug', 'settings', 'site_key', 'site_text', 'site_status', 'created_at', 'updated_at'];

const TABLES: Array<[string, string[], { getAttributes(): Record<string, { field?: string }>; getTableName(): unknown }]> = [
  ['field_lead_sources', SOURCES, FieldLeadSource],
  ['connect_sessions', SESSIONS, ConnectSession],
  ['connect_contacts', CONTACTS, ConnectContact],
  ['connect_cards', CARDS, ConnectCard],
  ['connect_events', EVENTS, ConnectEvent],
  ['enterprise_intake_drafts', DRAFTS, EnterpriseIntakeDraft],
  ['solution_packs', PACKS, SolutionPack],
  ['solution_pack_demos', PACK_DEMOS, SolutionPackDemo],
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

  it('the draft intake (SC9.1) is one per account, starts empty, and its visit link survives the visit being deleted', () => {
    expect(columnLine('enterprise_intake_drafts', 'enrollment_id')).toMatch(/enrollment_id UUID NOT NULL/);
    expect(DDL).toMatch(/uq_enterprise_intake_drafts_enrollment ON enterprise_intake_drafts \(enrollment_id\)/);
    expect(columnLine('enterprise_intake_drafts', 'answers')).toMatch(/JSONB NOT NULL DEFAULT '\{\}'::jsonb/);
    expect(columnLine('enterprise_intake_drafts', 'source_session_id')).toMatch(/REFERENCES connect_sessions\(id\) ON DELETE SET NULL/);
    expect(columnLine('enterprise_intake_drafts', 'promote_attempts')).toMatch(/INTEGER NOT NULL DEFAULT 0/);
    // Never a column of enterprise_intakes: nothing in the statements touches that table.
    expect(DDL).not.toMatch(/\benterprise_intakes\b/);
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

  it('foreign keys point only inside the Synapse Connect tables', () => {
    const refs = [...DDL.matchAll(/REFERENCES (\w+)/g)].map((m) => m[1]);
    expect(refs.length).toBeGreaterThan(0);
    for (const r of refs) expect(['field_lead_sources', 'connect_sessions', 'connect_contacts', 'connect_cards']).toContain(r);
  });
});

describe('Synapse Connect schema is additive and idempotent', () => {
  // SC8.3: the only ALTER allowed adds a nullable column, if absent, to a Synapse Connect table.
  // Card performance (2026-12-30) widens that by exactly one shape: a BOOLEAN or INTEGER column NOT NULL with a CONSTANT
  // default (is_internal false, visit_count 1). Postgres 11+ adds such a column as metadata only (no table rewrite), and
  // every existing row reads the default, so no reader ever sees NULL there.
  const ADD_COLUMN = /^ALTER TABLE (connect_\w+|field_lead_sources) ADD COLUMN IF NOT EXISTS (\w+) [A-Z]+(\(\d+\))?( NOT NULL DEFAULT (true|false|\d+))?$/;
  const CONSTANT_DEFAULT = / (BOOLEAN NOT NULL DEFAULT (true|false)|INTEGER NOT NULL DEFAULT \d+)$/;

  it('every statement is CREATE ... IF NOT EXISTS or an add-only column; nothing else alters or drops', () => {
    for (const sql of SYNAPSE_CONNECT_SCHEMA_STATEMENTS) {
      if (sql.startsWith('ALTER')) {
        expect(sql).toMatch(ADD_COLUMN);
        expect(sql.replace(CONSTANT_DEFAULT, '')).not.toMatch(/\b(NOT NULL|DEFAULT|DROP|RENAME|TYPE)\b/);
        continue;
      }
      expect(sql).toMatch(/^CREATE (TABLE|UNIQUE INDEX|INDEX) IF NOT EXISTS /);
      expect(sql.replace(/ON DELETE (CASCADE|SET NULL)/g, '')).not.toMatch(/\b(ALTER|DROP|TRUNCATE|DELETE|UPDATE)\b/);
    }
  });

  it('every added column is also in its CREATE TABLE, so a fresh database and production match', () => {
    const added = SYNAPSE_CONNECT_SCHEMA_STATEMENTS.map((sql) => ADD_COLUMN.exec(sql)).filter(Boolean) as RegExpExecArray[];
    expect(added.map((m) => m[2])).toEqual(['signup_email', 'enrollment_id', 'recipient', 'content_hash', 'is_internal', 'visit_count', 'last_seen_at', 'cost_cents', 'is_scanner', 'client_key', 'solution_pack_id', 'referral_profile_id']);
    for (const m of added) expect(ddlColumns(m[1])).toContain(m[2]);
  });

  it('REQUIRED_INDEXES equals every unique index the statements create (the idempotency keys)', () => {
    expect(sorted([...REQUIRED_INDEXES])).toEqual(sorted([
      'uq_field_lead_sources_slug', 'uq_field_lead_sources_code', 'uq_field_lead_sources_one_default',
      'uq_field_lead_sources_one_active', 'uq_field_lead_sources_brand_event', 'uq_connect_sessions_blueprint_token',
      'uq_connect_sessions_handoff_ref', 'uq_connect_contacts_capture_id', 'uq_connect_contacts_source_email',
      'uq_connect_cards_token', 'uq_connect_cards_contact', 'uq_connect_events_session_seq',
      'uq_enterprise_intake_drafts_enrollment',
      'uq_solution_packs_slug', 'uq_solution_pack_demos_session',
      'uq_solution_pack_calls_ref', 'uq_solution_pack_calls_call',
    ]));
  });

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
    expect(first).toEqual({ ok: true, missing: [], missingIndexes: [], missingSeeds: [] });
    expect(second).toEqual(first);
    expect({ tables: [...db.tables.keys()].sort(), indexes: [...db.indexes].sort() }).toEqual(snapshot);
    expect(snapshot.tables).toEqual(['connect_cards', 'connect_contacts', 'connect_events', 'connect_sessions', 'enterprise_intake_drafts', 'field_lead_sources', 'solution_pack_calls', 'solution_pack_demos', 'solution_packs']);
    expect(db.executed).toHaveLength(SYNAPSE_CONNECT_SCHEMA_STATEMENTS.length * 2);
    expect([db.leadSources.length, db.entryPoints.length, db.fieldSources.length]).toEqual([1, 7, 3]);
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
    db.tables.set('connect_cards', fakeDdlColumns('connect_cards').filter((c) => c !== 'send_claim'));
    const res = await ensureSynapseConnectSchema(db.query);
    expect(res.ok).toBe(false);
    expect(res.missing).toEqual([{ table: 'connect_cards', columns: ['send_claim'] }]);
  });

  it('a failing verification query degrades to a warning and never throws', async () => {
    const query = jest.fn(async (sql: string) => {
      if (sql.startsWith('SELECT')) throw new Error('connection terminated');
      return [[], 0];
    });
    await expect(ensureSynapseConnectSchema(query, async () => [])).resolves.toMatchObject({ ok: true });
    expect(warnSpy.mock.calls.map((c) => JSON.parse(c[0] as string).error_class)).toContain('SchemaVerificationFailed');
  });
});

describe('Synapse Connect ensure runs the seeds', () => {
  it('a seed function that throws is reported (SeedRunFailed), the ensure still resolves, ok is false', async () => {
    const err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const res = await ensureSynapseConnectSchema(fakeDb().query, async () => { throw new Error('boom'); });
      expect(res).toMatchObject({ ok: false, missingSeeds: ['seed_run'], missing: [], missingIndexes: [] });
      expect(err.mock.calls.map((c) => JSON.parse(c[0] as string).error_class)).toContain('SeedRunFailed');
    } finally { err.mockRestore(); log.mockRestore(); }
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
    expect(MIGRATION).not.toMatch(/\b(DROP|TRUNCATE)\b/);
    // SC8.3: an ALTER in the migration only ever adds a nullable column, if absent.
    const alters = MIGRATION.split('\n').filter((l) => /\bALTER\b/.test(l) && !l.startsWith('--'));
    expect(alters).toEqual([
      'ALTER TABLE connect_sessions ADD COLUMN IF NOT EXISTS signup_email VARCHAR(255);',
      'ALTER TABLE connect_sessions ADD COLUMN IF NOT EXISTS enrollment_id UUID;',
      'ALTER TABLE connect_cards ADD COLUMN IF NOT EXISTS recipient JSONB;',
      'ALTER TABLE connect_cards ADD COLUMN IF NOT EXISTS content_hash VARCHAR(64);',
      'ALTER TABLE connect_sessions ADD COLUMN IF NOT EXISTS is_internal BOOLEAN NOT NULL DEFAULT false;',
      'ALTER TABLE connect_sessions ADD COLUMN IF NOT EXISTS visit_count INTEGER NOT NULL DEFAULT 1;',
      'ALTER TABLE connect_sessions ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;',
      'ALTER TABLE field_lead_sources ADD COLUMN IF NOT EXISTS cost_cents INTEGER;',
      'ALTER TABLE connect_sessions ADD COLUMN IF NOT EXISTS is_scanner BOOLEAN NOT NULL DEFAULT false;',
      'ALTER TABLE connect_sessions ADD COLUMN IF NOT EXISTS client_key TEXT;',
      'ALTER TABLE field_lead_sources ADD COLUMN IF NOT EXISTS solution_pack_id UUID;',
      'ALTER TABLE field_lead_sources ADD COLUMN IF NOT EXISTS referral_profile_id UUID;',
    ]);
  });
});
