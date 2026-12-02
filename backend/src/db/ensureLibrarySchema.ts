import crypto from 'crypto';
import { sequelize } from '../config/database';

/**
 * Shared Library tables (LB2.1, CC-20261201-hn2n; spec section 7, C1, C2, C8, C9, C12, C17, D5, D11). Additive and
 * idempotent, created at boot by libraryBoot.ts (the ensureBoardSchema pattern). No existing table changes.
 *
 *   library_items     one per owner, type and name (ignoring case); no audience column (C8)
 *   library_versions  a version is never deleted, and its envelope, sha256, check result, submitter and key never change
 *                     (trigger); its approved audience never changes once set (trigger); its sha256 is the sha256 of its
 *                     envelope (CHECK)
 *   library_grants    one per person, version and device (C12)
 *   library_installs  one per person, item and device, with the version in place now or none (C2, D11)
 *   library_events    append-only (row trigger), with each install change's id and number unique per person, item and device
 *   Items, versions and events also refuse TRUNCATE (a statement trigger), which row triggers do not cover.
 *
 * ONE list (LIBRARY_OBJECTS) creates every index and trigger, names every CHECK rule and foreign key, and is the list
 * readiness checks (C17), together with the NOT NULL columns in REQUIRED. Readiness compares MEANING, not printed text,
 * because Postgres 15 and 16 print definitions differently (D5): an index by its table, uniqueness, columns, expressions
 * and condition; a CHECK rule or foreign key by its columns, operator and values, keeping the case of every quoted value; a
 * trigger by its table, timing and events, that it fires in normal sessions (enabled 'O' or 'A'; 'D' is disabled and 'R'
 * fires only during replication), and a sha256 of its function's normalized body.
 * Postgres 15 is untested: CI runs Postgres 16 only (D5). POST.1 checks full readiness on production.
 *
 * Failure: a statement that fails is logged and boot continues; readiness then reports exactly what is missing or wrong,
 * and only the Library routes answer 503 (libraryBoot.ts). The rest of the board is unaffected.
 */

const LIBRARY_TABLES = ['library_items', 'library_versions', 'library_grants', 'library_installs', 'library_events'] as const;

const TABLE_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS library_items (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     type VARCHAR(16) NOT NULL CONSTRAINT library_items_type_check CHECK (type IN ('skill', 'prompt')),
     name VARCHAR(80) NOT NULL,
     owner_email VARCHAR(320) NOT NULL,
     live_version_id UUID,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE TABLE IF NOT EXISTS library_versions (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     item_id UUID NOT NULL CONSTRAINT library_versions_item_fk REFERENCES library_items(id),
     version_number INTEGER CONSTRAINT library_versions_number_check CHECK (version_number > 0),
     envelope TEXT NOT NULL,
     sha256 VARCHAR(64) NOT NULL CONSTRAINT library_versions_sha256_check CHECK (sha256 ~ '^[0-9a-f]{64}$'),
     check_result JSONB NOT NULL,
     submitter_email VARCHAR(320) NOT NULL,
     idempotency_key VARCHAR(64) NOT NULL,
     status VARCHAR(16) NOT NULL DEFAULT 'submitted'
       CONSTRAINT library_versions_status_check CHECK (status IN ('submitted', 'approved', 'sent_back', 'rejected', 'withdrawn', 'pulled')),
     approved_audience VARCHAR(32) CONSTRAINT library_versions_audience_check CHECK (approved_audience IN ('employees', 'employees_and_interns')),
     decided_by_email VARCHAR(320),
     decided_at TIMESTAMPTZ,
     decision_note TEXT,
     pulled_at TIMESTAMPTZ,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     CONSTRAINT library_versions_envelope_hash_check CHECK (sha256 = encode(sha256(convert_to(envelope, 'UTF8')), 'hex'))
   )`,
  `CREATE TABLE IF NOT EXISTS library_grants (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     person_email VARCHAR(320) NOT NULL,
     version_id UUID NOT NULL CONSTRAINT library_grants_version_fk REFERENCES library_versions(id),
     device_id VARCHAR(64) NOT NULL,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE TABLE IF NOT EXISTS library_installs (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     person_email VARCHAR(320) NOT NULL,
     item_id UUID NOT NULL CONSTRAINT library_installs_item_fk REFERENCES library_items(id),
     device_id VARCHAR(64) NOT NULL,
     version_id UUID CONSTRAINT library_installs_version_fk REFERENCES library_versions(id),
     last_change_number INTEGER NOT NULL DEFAULT 0 CONSTRAINT library_installs_change_check CHECK (last_change_number >= 0),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE TABLE IF NOT EXISTS library_events (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     kind VARCHAR(24) NOT NULL
       CONSTRAINT library_events_kind_check CHECK (kind IN ('submitted', 'approved', 'sent_back', 'rejected', 'withdrawn', 'pulled', 'install_change')),
     item_id UUID,
     version_id UUID,
     actor_email VARCHAR(320),
     person_email VARCHAR(320),
     device_id VARCHAR(64),
     change_id UUID,
     change_number INTEGER,
     detail JSONB NOT NULL DEFAULT '{}'::jsonb,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
];

/** The trigger functions' bodies: the same text creates them and is hashed for readiness. */
export const VERSION_GUARD_BODY = `
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'library_versions_fixed: a submitted version is never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.envelope IS DISTINCT FROM OLD.envelope OR NEW.sha256 IS DISTINCT FROM OLD.sha256
     OR NEW.check_result IS DISTINCT FROM OLD.check_result OR NEW.submitter_email IS DISTINCT FROM OLD.submitter_email
     OR NEW.item_id IS DISTINCT FROM OLD.item_id OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key THEN
    RAISE EXCEPTION 'library_versions_fixed: a submitted version cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.approved_audience IS NOT NULL AND NEW.approved_audience IS DISTINCT FROM OLD.approved_audience THEN
    RAISE EXCEPTION 'library_versions_audience_fixed: an approved audience cannot change' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
`;
export const EVENTS_GUARD_BODY = `
BEGIN
  RAISE EXCEPTION 'library_events_append_only: events are never changed or deleted' USING ERRCODE = 'check_violation';
END
`;
export const NO_TRUNCATE_BODY = `
BEGIN
  RAISE EXCEPTION 'library_no_truncate: the Library keeps every item, version and event' USING ERRCODE = 'check_violation';
END
`;

type IndexSpec = { kind: 'index'; name: string; table: string; sql: string };
type RuleSpec = { kind: 'check' | 'fk'; name: string; table: string; def: string };
type TriggerSpec = { kind: 'trigger'; name: string; table: string; fn: string; body: string; sql: string };
export type LibraryObject = IndexSpec | RuleSpec | TriggerSpec;

const trigger = (name: string, table: string, fn: string, body: string, timing: string, each: 'ROW' | 'STATEMENT'): TriggerSpec =>
  ({ kind: 'trigger', name, table, fn, body, sql: `CREATE TRIGGER ${name} ${timing} ON ${table} FOR EACH ${each} EXECUTE FUNCTION ${fn}()` });

/** Every named object readiness checks. Indexes and triggers are created from here; CHECK rules and foreign keys are in the CREATE TABLEs. */
export const LIBRARY_OBJECTS: LibraryObject[] = [
  { kind: 'index', name: 'library_items_owner_name', table: 'library_items', sql: 'CREATE UNIQUE INDEX IF NOT EXISTS library_items_owner_name ON library_items (owner_email, type, lower(name))' },
  { kind: 'index', name: 'library_items_listed_name', table: 'library_items', sql: 'CREATE UNIQUE INDEX IF NOT EXISTS library_items_listed_name ON library_items (type, lower(name)) WHERE live_version_id IS NOT NULL' },
  { kind: 'index', name: 'library_versions_item_number', table: 'library_versions', sql: 'CREATE UNIQUE INDEX IF NOT EXISTS library_versions_item_number ON library_versions (item_id, version_number)' },
  { kind: 'index', name: 'library_versions_submitter_key', table: 'library_versions', sql: 'CREATE UNIQUE INDEX IF NOT EXISTS library_versions_submitter_key ON library_versions (submitter_email, idempotency_key)' },
  { kind: 'index', name: 'library_versions_item', table: 'library_versions', sql: 'CREATE INDEX IF NOT EXISTS library_versions_item ON library_versions (item_id, created_at)' },
  { kind: 'index', name: 'library_grants_person_version_device', table: 'library_grants', sql: 'CREATE UNIQUE INDEX IF NOT EXISTS library_grants_person_version_device ON library_grants (person_email, version_id, device_id)' },
  { kind: 'index', name: 'library_installs_person_item_device', table: 'library_installs', sql: 'CREATE UNIQUE INDEX IF NOT EXISTS library_installs_person_item_device ON library_installs (person_email, item_id, device_id)' },
  { kind: 'index', name: 'library_events_change_number', table: 'library_events', sql: "CREATE UNIQUE INDEX IF NOT EXISTS library_events_change_number ON library_events (person_email, item_id, device_id, change_number) WHERE kind = 'install_change'" },
  { kind: 'index', name: 'library_events_change_id', table: 'library_events', sql: "CREATE UNIQUE INDEX IF NOT EXISTS library_events_change_id ON library_events (person_email, item_id, device_id, change_id) WHERE kind = 'install_change'" },
  { kind: 'index', name: 'library_events_item', table: 'library_events', sql: 'CREATE INDEX IF NOT EXISTS library_events_item ON library_events (item_id, created_at)' },
  { kind: 'check', name: 'library_items_type_check', table: 'library_items', def: "type IN ('skill', 'prompt')" },
  { kind: 'check', name: 'library_versions_number_check', table: 'library_versions', def: 'version_number > 0' },
  { kind: 'check', name: 'library_versions_sha256_check', table: 'library_versions', def: "sha256 ~ '^[0-9a-f]{64}$'" },
  { kind: 'check', name: 'library_versions_status_check', table: 'library_versions', def: "status IN ('submitted', 'approved', 'sent_back', 'rejected', 'withdrawn', 'pulled')" },
  { kind: 'check', name: 'library_versions_audience_check', table: 'library_versions', def: "approved_audience IN ('employees', 'employees_and_interns')" },
  { kind: 'check', name: 'library_versions_envelope_hash_check', table: 'library_versions', def: "sha256 = encode(sha256(convert_to(envelope, 'UTF8')), 'hex')" },
  { kind: 'check', name: 'library_installs_change_check', table: 'library_installs', def: 'last_change_number >= 0' },
  { kind: 'check', name: 'library_events_kind_check', table: 'library_events', def: "kind IN ('submitted', 'approved', 'sent_back', 'rejected', 'withdrawn', 'pulled', 'install_change')" },
  { kind: 'fk', name: 'library_versions_item_fk', table: 'library_versions', def: 'FOREIGN KEY (item_id) REFERENCES library_items(id)' },
  { kind: 'fk', name: 'library_grants_version_fk', table: 'library_grants', def: 'FOREIGN KEY (version_id) REFERENCES library_versions(id)' },
  { kind: 'fk', name: 'library_installs_item_fk', table: 'library_installs', def: 'FOREIGN KEY (item_id) REFERENCES library_items(id)' },
  { kind: 'fk', name: 'library_installs_version_fk', table: 'library_installs', def: 'FOREIGN KEY (version_id) REFERENCES library_versions(id)' },
  // Events in the order Postgres prints them (INSERT, DELETE, UPDATE, TRUNCATE), so the printed definition matches this one.
  trigger('library_versions_guard', 'library_versions', 'library_versions_guard_fn', VERSION_GUARD_BODY, 'BEFORE DELETE OR UPDATE', 'ROW'),
  trigger('library_events_guard', 'library_events', 'library_events_guard_fn', EVENTS_GUARD_BODY, 'BEFORE DELETE OR UPDATE', 'ROW'),
  trigger('library_items_no_truncate', 'library_items', 'library_no_truncate_fn', NO_TRUNCATE_BODY, 'BEFORE TRUNCATE', 'STATEMENT'),
  trigger('library_versions_no_truncate', 'library_versions', 'library_no_truncate_fn', NO_TRUNCATE_BODY, 'BEFORE TRUNCATE', 'STATEMENT'),
  trigger('library_events_no_truncate', 'library_events', 'library_no_truncate_fn', NO_TRUNCATE_BODY, 'BEFORE TRUNCATE', 'STATEMENT'),
];

/** Columns that must stay NOT NULL (readiness checks each one: a dropped NOT NULL would let a NULL envelope past its CHECK). */
export const REQUIRED: Record<(typeof LIBRARY_TABLES)[number], string[]> = {
  library_items: ['id', 'type', 'name', 'owner_email', 'created_at'],
  library_versions: ['id', 'item_id', 'envelope', 'sha256', 'check_result', 'submitter_email', 'idempotency_key', 'status', 'created_at'],
  library_grants: ['id', 'person_email', 'version_id', 'device_id', 'created_at'],
  library_installs: ['id', 'person_email', 'item_id', 'device_id', 'last_change_number', 'updated_at'],
  library_events: ['id', 'kind', 'detail', 'created_at'],
};

/** Every statement startup runs, in order. Functions are replaced with the right body every time; a trigger is created only if missing. */
export function libraryStatements(): string[] {
  const out = [...TABLE_STATEMENTS];
  const functions = new Set<string>();
  for (const o of LIBRARY_OBJECTS) {
    if (o.kind === 'index') out.push(o.sql);
    if (o.kind === 'trigger') {
      if (!functions.has(o.fn)) { functions.add(o.fn); out.push(`CREATE OR REPLACE FUNCTION ${o.fn}() RETURNS trigger LANGUAGE plpgsql AS $fn$${o.body}$fn$`); }
      out.push(`DO $do$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE t.tgname = '${o.name}' AND c.relname = '${o.table}' AND n.nspname = current_schema()) THEN ${o.sql}; END IF; END $do$`);
    }
  }
  return out;
}

const errorName = (err: unknown): string => (err instanceof Error ? err.name : 'DatabaseError');
const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err)).split('\n')[0];

export async function ensureLibrarySchema(run: (sql: string) => Promise<unknown> = (sql) => sequelize.query(sql)): Promise<void> {
  for (const sql of libraryStatements()) {
    try { await run(sql); } catch (err: unknown) {
      console.warn(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event: 'library_schema_statement_failed',
        outcome: 'failure', error_class: errorName(err), context: { message: errorText(err).slice(0, 200) } }));
    }
  }
}

// ---- Readiness (C17, D5) -------------------------------------------------------------------------------------------

/**
 * Pure: an index, CHECK, foreign key or trigger definition reduced to its meaning, however Postgres prints it. Text
 * outside quotes is lower-cased; quoted values keep their case, because 'A' and 'a' are different allowed values.
 */
export function normalizeDef(def: string): string {
  return String(def).split(/('(?:[^']|'')*')/).map((part, i) => {
    if (i % 2 === 1) return part; // a quoted value, exactly as written: its case, spaces and brackets all count
    return part.toLowerCase()
      .replace(/\bpublic\./g, '')
      .replace(/\bif not exists\b/g, '')
      .replace(/\busing btree\b/g, '')
      .replace(/::(character varying|text|name|bpchar|integer|jsonb|uuid|bigint)(\[\])?/g, '') // casts Postgres adds when printing
      .replace(/\s+/g, '')
      .replace(/[()]/g, '')
      .replace(/=anyarray\[/g, 'in') // "col = ANY (ARRAY['a', 'b'])" is how Postgres prints "col IN ('a', 'b')"
      .replace(/\]/g, '');
  }).join('').replace(/^check/, '');
}

/** Pure: a function body reduced to its tokens, so spacing or line endings never change its hash. */
export const bodyHash = (body: string): string => crypto.createHash('sha256').update(String(body).replace(/\s+/g, ' ').trim()).digest('hex');

type DefRow = { name: string; table: string; def: string };
type TriggerRow = DefRow & { enabled: string; body: string };
export interface CatalogRows {
  tables: string[];
  indexes: DefRow[];
  checks: DefRow[];
  fks: DefRow[];
  triggers: TriggerRow[];
  /** "table.column" for every REQUIRED column that is NOT NULL now. */
  notNull: string[];
}

/** Postgres's tgenabled: 'O' fires in normal sessions, 'A' always, 'R' only during replication, 'D' never. */
const FIRES = new Set(['O', 'A']);

/** Pure: what is missing or wrong, given what the catalog holds. Empty means ready. */
export function libraryProblems(cat: CatalogRows): string[] {
  const problems: string[] = [];
  for (const t of LIBRARY_TABLES) if (!cat.tables.includes(t)) problems.push(`table ${t} is missing`);
  for (const o of LIBRARY_OBJECTS) {
    if (o.kind === 'index') {
      const row = cat.indexes.find((r) => r.name === o.name);
      if (!row) problems.push(`index ${o.name} is missing`);
      else if (row.table !== o.table || normalizeDef(row.def) !== normalizeDef(o.sql)) problems.push(`index ${o.name} is not the expected one`);
    } else if (o.kind === 'check' || o.kind === 'fk') {
      const row = (o.kind === 'check' ? cat.checks : cat.fks).find((r) => r.name === o.name);
      const label = o.kind === 'check' ? 'check' : 'foreign key';
      if (!row) problems.push(`${label} ${o.name} is missing`);
      else if (row.table !== o.table || normalizeDef(row.def) !== normalizeDef(o.def)) problems.push(`${label} ${o.name} is not the expected one`);
    } else if (o.kind === 'trigger') {
      const row = cat.triggers.find((r) => r.name === o.name);
      if (!row) problems.push(`trigger ${o.name} is missing`);
      else {
        if (row.table !== o.table || normalizeDef(row.def) !== normalizeDef(o.sql)) problems.push(`trigger ${o.name} is not the expected one`);
        if (!FIRES.has(row.enabled)) problems.push(`trigger ${o.name} does not fire in normal sessions (enabled = ${row.enabled})`);
        if (bodyHash(row.body) !== bodyHash(o.body)) problems.push(`trigger ${o.name} runs a changed function`);
      }
    }
  }
  for (const [table, cols] of Object.entries(REQUIRED)) {
    if (!cat.tables.includes(table)) continue; // already reported as missing
    for (const c of cols) if (!cat.notNull.includes(`${table}.${c}`)) problems.push(`column ${table}.${c} is no longer NOT NULL`);
  }
  return problems;
}

const names = (kind: LibraryObject['kind']): string[] => LIBRARY_OBJECTS.filter((o) => o.kind === kind).map((o) => o.name);
type Row = Record<string, unknown>;
type Query = (sql: string, replacements: Record<string, unknown>) => Promise<Array<Row | string>>;
const defaultQuery: Query = async (sql, replacements) => { const [rows] = await sequelize.query(sql, { replacements }); return rows as Array<Row | string>; };
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const defRows = (rows: Array<Row | string>): DefRow[] => rows.filter((r): r is Row => typeof r === 'object' && r !== null).map((r) => ({ name: str(r.name), table: str(r.table), def: str(r.def) }));

/** Reads the catalog. Every name is cast to text (the ensureBoardSchema lesson: sql_identifier rows arrive as bare strings). */
export async function readLibraryCatalog(query: Query = defaultQuery): Promise<CatalogRows> {
  const tables = await query(`SELECT table_name::text AS name FROM information_schema.tables WHERE table_schema = current_schema() AND table_name::text IN (:names)`, { names: [...LIBRARY_TABLES] });
  const indexes = await query(`SELECT ic.relname::text AS name, tc.relname::text AS "table", pg_get_indexdef(i.indexrelid) AS def
      FROM pg_index i JOIN pg_class ic ON ic.oid = i.indexrelid JOIN pg_class tc ON tc.oid = i.indrelid JOIN pg_namespace n ON n.oid = tc.relnamespace
      WHERE n.nspname = current_schema() AND ic.relname::text IN (:names)`, { names: names('index') });
  const rules = (type: 'c' | 'f', list: string[]) => query(`SELECT c.conname::text AS name, tc.relname::text AS "table", pg_get_constraintdef(c.oid) AS def
      FROM pg_constraint c JOIN pg_class tc ON tc.oid = c.conrelid JOIN pg_namespace n ON n.oid = tc.relnamespace
      WHERE n.nspname = current_schema() AND c.contype = '${type}' AND c.conname::text IN (:names)`, { names: list });
  const checks = await rules('c', names('check'));
  const fks = await rules('f', names('fk'));
  const triggers = await query(`SELECT t.tgname::text AS name, tc.relname::text AS "table", t.tgenabled::text AS enabled, pg_get_triggerdef(t.oid) AS def, p.prosrc AS body
      FROM pg_trigger t JOIN pg_class tc ON tc.oid = t.tgrelid JOIN pg_namespace n ON n.oid = tc.relnamespace JOIN pg_proc p ON p.oid = t.tgfoid
      WHERE n.nspname = current_schema() AND NOT t.tgisinternal AND t.tgname::text IN (:names)`, { names: names('trigger') });
  const notNull = await query(`SELECT table_name::text || '.' || column_name::text AS name FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name::text IN (:names) AND is_nullable::text = 'NO'`, { names: [...LIBRARY_TABLES] });
  const name = (r: Row | string): string => (typeof r === 'string' ? r : str(r?.name));
  return {
    tables: tables.map(name).filter(Boolean), indexes: defRows(indexes), checks: defRows(checks), fks: defRows(fks),
    triggers: triggers.filter((r): r is Row => typeof r === 'object' && r !== null).map((r) => ({ name: str(r.name), table: str(r.table), def: str(r.def), enabled: str(r.enabled), body: str(r.body) })),
    notNull: notNull.map(name).filter(Boolean),
  };
}

/** Library readiness: { ready, problems }. Never throws: a failed read is a problem, not a crash. */
export async function libraryReadiness(query: Query = defaultQuery): Promise<{ ready: boolean; problems: string[] }> {
  try {
    const problems = libraryProblems(await readLibraryCatalog(query));
    return { ready: problems.length === 0, problems };
  } catch (err: unknown) {
    return { ready: false, problems: ['the catalog could not be read: ' + errorText(err).slice(0, 160)] };
  }
}

export { LIBRARY_TABLES };
