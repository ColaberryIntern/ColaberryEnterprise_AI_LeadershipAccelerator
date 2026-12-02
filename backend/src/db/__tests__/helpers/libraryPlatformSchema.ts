import fs from 'fs';
import path from 'path';
import type { Sequelize } from 'sequelize';

/**
 * The ONE shared setup for every database test that uses the board's real sign-in, queue, people or internship lookups
 * (LB2.3, CC-20261201-hn2n; execution contract D8). Integration tests only: it needs the empty database the integration
 * runner (scripts/ci/runIntegrationSuites.js) gives each test file through DATABASE_URL. Never point it at a real database.
 *
 * Setup, in order (each step is the repository's own model or schema code; nothing is hand-written, stubbed or mocked):
 *   0  the SQL error recorder is added as a Sequelize `afterConnect` hook BEFORE anything connects, then the database is
 *      checked: any table at all and the setup stops (it never drops anything)
 *   1  models/index
 *   2  the models the queue imports only while it runs: GovQualification, GovAiVetting, GovProposalDocumentGap,
 *      GovProposalDocument, GovProposalDocumentVersion, GovProposalGateReview
 *   3  sequelize.sync(), ONCE (a second full sync on the same database hangs: resolveProjectForNewBuildRace.integration.test.ts)
 *   4  ensureAgentDomainProjectSchema(); the whole migration seeds/migrations/20260905_add_person_identity.sql on ONE
 *      connection (it has its own BEGIN and COMMIT); ensurePlacementSchema(); ensureAdmissionsOpsIdentitySchema();
 *      ensureGrowthJourneySchema() (ADDED under D8's rule for a missed table: growth_journey_profiles and
 *      growth_journey_enrollments, D1 link 5, have models that models/index does not load, and this is their production
 *      DDL, whose lead_id has no foreign key, as in production); ensureGovProposalDocumentGapsSchema()
 *   5  startBoard(): the board's tables, then the Library's
 * It then confirms every table and column in REQUIRED exists, and fails naming each one that does not.
 *
 * The recorder wraps `query` on every Postgres connection and keeps, for each failed statement, ONLY the SQL error code
 * and the name of a missing table, column or other object, never SQL text or values. It records errors the code hides
 * (the gov pipeline, its intern list, build progress, government needs and names all swallow theirs). Errors during setup
 * are kept in their own list and reported once; each test then starts from an empty list and calls assertNoSqlErrors()
 * (or takeSqlErrors() when it caused an error on purpose).
 *
 * Runs once per process (= once per database: one test file per database). A second call returns the first result.
 */

export interface SqlErrorRecord { code: string; object: string | null }

/** Every table and column the Library's tests read (D1 links, sign-in, queue, internship, Library). */
export const REQUIRED: Record<string, string[]> = {
  enrollments: ['id', 'email', 'lead_id', 'person_id'],
  admin_users: ['id', 'email'],
  leads: ['id', 'email', 'person_id', 'ghl_contact_id'],
  org_members: ['id', 'email', 'enrollment_id', 'platform_identity_id'],
  platform_identities: ['id', 'primary_email'],
  platform_identity_links: ['id', 'platform_identity_id', 'link_type', 'linked_entity_id', 'link_source'],
  persons: ['id', 'primary_email'],
  explorer_journey_profiles: ['enrollment_id', 'lead_id', 'email_normalized'],
  growth_journey_profiles: ['enrollment_id', 'lead_id'],
  growth_journey_enrollments: ['enrollment_id', 'lead_id'],
  job_search_inboxes: ['enrollment_id', 'address', 'mailbox', 'verified_at'],
  admissions_ops_identity_links: ['enterprise_ref', 'system', 'system_id', 'status', 'decided_by'],
  internship_applications: ['enrollment_id', 'state'],
  board_sessions: ['id', 'email'], board_signin_codes: ['id', 'email'], community_members: ['enrollment_id', 'display_name'],
  delivery_project_members: ['platform_identity_id', 'status'], agent_domain_projects: ['domain_key'], agent_domain_build_authorizations: [],
  project_lifecycle_states: [], ai_agents: [], student_task_lists: [], student_tasks: ['story_id', 'verified_at'],
  agent_domain_change_requests: [], tenants: [], organizations: [], delivery_engagements: [], gov_qualifications: [], gov_ai_vettings: [],
  contract_tracks: [], projects: [], gov_proposal_document_gaps: ['need', 'need_key', 'resolution_payload'], gov_proposal_documents: [],
  gov_proposal_document_versions: [], gov_proposal_gate_reviews: [], cohort_memberships: [], cohorts: [],
  library_items: ['live_version_id'], library_versions: ['approved_audience', 'status'], library_grants: [], library_installs: [], library_events: [],
};

export interface PlatformSchema {
  sequelize: Sequelize;
  /** SQL errors recorded during setup (also printed once, codes and object names only). */
  setupErrors: readonly SqlErrorRecord[];
  /** Errors recorded since the last take or clear, without clearing them. */
  sqlErrors(): SqlErrorRecord[];
  /** Returns and clears the errors recorded since the last take or clear (for a test that caused one on purpose). */
  takeSqlErrors(): SqlErrorRecord[];
  /** Throws, listing them, if any SQL error was recorded since the last take or clear, even one the code hid. Clears the list. */
  assertNoSqlErrors(): void;
}

const MISSING = /\b(relation|column|function|type|schema|index|constraint|table|sequence|view|trigger)\s+"?([A-Za-z0-9_.]+)"?(?:\s+of relation\s+"?([A-Za-z0-9_]+)"?)?\s+does not exist/i;

/** Only the code and a missing object's name: never the message, the SQL or a value. */
export function toRecord(err: unknown): SqlErrorRecord {
  const e = (typeof err === 'object' && err !== null ? err : {}) as { code?: unknown; message?: unknown };
  const m = MISSING.exec(String(e.message ?? ''));
  const object = m ? (m[3] ? `${m[3]}.${m[2]}` : m[2]) : null;
  return { code: String(e.code ?? 'unknown').slice(0, 8), object };
}

type Callback = (err: unknown, res: unknown) => void;
type PgConnection = { query: (...args: unknown[]) => unknown; lb23Recorder?: boolean };

/** Wraps one pg connection's query (callback and promise forms) so every failure is recorded, then passed on unchanged. */
export function wrapConnection(conn: PgConnection, record: (r: SqlErrorRecord) => void): void {
  if (!conn || typeof conn.query !== 'function' || conn.lb23Recorder) return;
  const original = conn.query.bind(conn);
  conn.query = (...args: unknown[]) => {
    const last = args[args.length - 1];
    if (typeof last === 'function') {
      const cb = last as Callback;
      return original(...args.slice(0, -1), (err: unknown, res: unknown) => { if (err) record(toRecord(err)); cb(err, res); });
    }
    const out = original(...args) as { then?: unknown; catch?: (f: (e: unknown) => unknown) => unknown } | undefined;
    if (out && typeof out.then === 'function' && typeof out.catch === 'function') {
      return out.catch((err: unknown) => { record(toRecord(err)); throw err; });
    }
    return out;
  };
  conn.lb23Recorder = true;
}

let once: Promise<PlatformSchema> | null = null;

export function setupLibraryPlatformSchema(): Promise<PlatformSchema> {
  if (!once) once = build();
  return once;
}

async function build(): Promise<PlatformSchema> {
  if (!process.env.DATABASE_URL) throw new Error('libraryPlatformSchema: DATABASE_URL is required (an empty integration database)');
  const { sequelize } = await import('../../../config/database');
  let list: SqlErrorRecord[] = [];
  installRecorder(sequelize, (r) => list.push(r));

  await refuseNonEmpty(sequelize);
  await runSetupSteps(sequelize);
  const missing = await missingRequired(sequelize);
  const setupErrors = list;
  list = [];
  console.log(JSON.stringify({ event: 'library_platform_schema_ready', setupErrors, missing }));
  if (missing.length) throw new Error('libraryPlatformSchema: missing after setup: ' + missing.join(', '));

  return {
    sequelize,
    setupErrors,
    sqlErrors: () => [...list],
    takeSqlErrors: () => { const out = list; list = []; return out; },
    assertNoSqlErrors: () => {
      const out = list;
      list = [];
      if (out.length) throw new Error('SQL errors were recorded (codes and objects only): ' + JSON.stringify(out));
    },
  };
}

function installRecorder(sequelize: Sequelize, record: (r: SqlErrorRecord) => void): void {
  const pool = (sequelize.connectionManager as unknown as { pool?: { size?: number; write?: { size?: number } } }).pool;
  const open = Number(pool?.size ?? pool?.write?.size ?? 0);
  if (open > 0) throw new Error('libraryPlatformSchema: the recorder must be added before anything connects, and a connection is already open');
  sequelize.addHook('afterConnect', 'lb23SqlErrorRecorder', (connection: unknown) => { wrapConnection(connection as PgConnection, record); });
}

async function refuseNonEmpty(sequelize: Sequelize): Promise<void> {
  const [rows] = await sequelize.query(
    "SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog', 'information_schema') AND table_schema NOT LIKE 'pg_toast%'");
  const n = Number((rows as Array<{ n: number }>)[0]?.n ?? -1);
  if (n !== 0) throw new Error(`libraryPlatformSchema: refusing a database that is not empty (${n} tables). It never drops anything.`);
}

async function runSetupSteps(sequelize: Sequelize): Promise<void> {
  await import('../../../models');
  await Promise.all([
    import('../../../models/GovQualification'), import('../../../models/GovAiVetting'), import('../../../models/GovProposalDocumentGap'),
    import('../../../models/GovProposalDocument'), import('../../../models/GovProposalDocumentVersion'), import('../../../models/GovProposalGateReview'),
  ]);
  await sequelize.sync();
  const { ensureAgentDomainProjectSchema } = await import('../../ensureAgentDomainProjectSchema');
  await ensureAgentDomainProjectSchema();
  await runMigrationOnOneConnection(sequelize, path.join(__dirname, '..', '..', '..', 'seeds', 'migrations', '20260905_add_person_identity.sql'));
  const { ensurePlacementSchema } = await import('../../ensurePlacementSchema');
  await ensurePlacementSchema();
  const { ensureAdmissionsOpsIdentitySchema } = await import('../../ensureAdmissionsOpsIdentitySchema');
  await ensureAdmissionsOpsIdentitySchema();
  const { ensureGrowthJourneySchema } = await import('../../ensureGrowthJourneySchema');
  await ensureGrowthJourneySchema();
  const { ensureGovProposalDocumentGapsSchema } = await import('../../ensureGovProposalDocumentGapsSchema');
  await ensureGovProposalDocumentGapsSchema();
  const { startBoard } = await import('../../../boot/boardBoot');
  await startBoard();
}

/** The migration has its own BEGIN and COMMIT, so it runs whole, on one connection, outside any other transaction. */
async function runMigrationOnOneConnection(sequelize: Sequelize, file: string): Promise<void> {
  const sql = fs.readFileSync(file, 'utf8');
  const manager = sequelize.connectionManager as unknown as { getConnection: (o?: object) => Promise<PgConnection>; releaseConnection: (c: PgConnection) => Promise<void> };
  const conn = await manager.getConnection({ type: 'write' });
  const run = (text: string) => new Promise<void>((resolve, reject) => { conn.query(text, (err: unknown) => (err ? reject(err) : resolve())); });
  try {
    await run(sql);
  } catch (err) {
    // A failed statement leaves the migration's own transaction open and aborted: end it before the connection goes back.
    await run('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    await manager.releaseConnection(conn);
  }
}

async function missingRequired(sequelize: Sequelize): Promise<string[]> {
  const [rows] = await sequelize.query(
    "SELECT table_name::text AS t, column_name::text AS c FROM information_schema.columns WHERE table_schema = 'public' AND table_name::text IN (:tables)",
    { replacements: { tables: Object.keys(REQUIRED) } });
  const have = new Set((rows as Array<{ t: string; c: string }>).map((r) => `${r.t}.${r.c}`));
  const tables = new Set((rows as Array<{ t: string }>).map((r) => r.t));
  const missing: string[] = [];
  for (const [t, cols] of Object.entries(REQUIRED)) {
    if (!tables.has(t)) { missing.push(t); continue; }
    for (const c of cols) if (!have.has(`${t}.${c}`)) missing.push(`${t}.${c}`);
  }
  return missing;
}
