/**
 * INTEGRATION TEST (LB2.6, CC-20261201-hn2n): "Startup" from the execution contract ("How the difficult tests run"). The
 * board server is started twice on two databases, and the second start must change nothing. Requires DATABASE_URL; the CI
 * integration tier (scripts/ci/runIntegrationSuites.js) gives this file its own EMPTY database. Never point it at a real
 * database: it refuses any database whose name does not start with `test`.
 *
 * "The board server" is startBoard() (boot/boardBoot.ts: the board's tables, then the Library's) with boardRoutes mounted in
 * Express. server.ts is never imported, because it also starts scheduled jobs. The sign-in mail is mocked and must not run,
 * and every outbound http/https request is recorded: none may go anywhere but this machine.
 *
 *   database 1  the integration tier's empty database (checked to hold no table at all)
 *   database 2  a NEW test database made by this file, holding only main's board tables: the four tables
 *               ensureBoardSchema() creates (db/ensureBoardSchema.ts is byte-identical to origin/main on this branch), with
 *               one row in each. Built from the repository's own code; production's structure is never copied.
 *
 * Each database: start once, then start again. What is compared after each start (and printed as one JSON line,
 * `library_startup_compared`):
 *   structure  every column (table, name, type, nullability, default), index (name and definition), constraint (name and
 *              definition), trigger (name, enabled state, definition), function in public (name and md5 of its body),
 *              sequence and extension
 *   rows       every table's row count and the md5 of all its rows in a fixed order
 * Proved:
 *   - before the first start the board answers 503 through the mounted routes; after each start it answers 401 (ready,
 *     asks for a sign-in), Library readiness is true and lists no problem
 *   - database 1: the first start creates the board's 4 and the Library's 5 tables; the second start changes no structure
 *     and no row (a Library row and a board session written between the starts are still there, unchanged)
 *   - database 2: the first start leaves main's board tables and their rows exactly as they were and adds only the Library;
 *     the Library's structure is identical to database 1's; the second start changes nothing
 */
import http from 'http';
import https from 'https';
import type { Sequelize } from 'sequelize';

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[libraryStartup.integration] SKIPPED: no DATABASE_URL. These start the board server against a real Postgres; without one they are not evidence.');
}

const mockMail = jest.fn(async () => { throw new Error('the sign-in mail must not run during startup'); });
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: mockMail }));

jest.setTimeout(120_000);

// board_bid_rubrics: added on main 2026-12-03 (#4657, the bid rubric on the decision Brief), created by ensureBoardSchema.
// board_gov_decisions: added 2026-12-03 (#4668, a gov contract is deciding until Ali or Kes presses "We're bidding"), created by ensureBoardSchema.
const BOARD = ['board_bid_rubrics', 'board_gov_decisions', 'board_sessions', 'board_signin_codes', 'board_ticket_events', 'board_tickets'];
const LIBRARY = ['library_events', 'library_grants', 'library_installs', 'library_items', 'library_versions'];
// SYNAPSE School (CC-20261205-sch1): ensureBoardSchema also creates these, so they exist wherever it ran (database 2's
// "main's board tables" included). Only the BOARD tables get a seeded row; the School tables start empty.
const SCHOOL = ['board_school_handoffs', 'board_school_setup', 'board_school_shares'];
// SYNAPSE 1.71.0 Agent Builder (CC-20261205-sch1): boardBoot.startBoard also runs ensureCapabilityProposalSchema, so these exist
// after any start (not after ensureBoardSchema alone, so not in database 2's "main's board tables"). They start empty.
// (A later branch that boots its own tables adds its own group here the same way.)
const CAPABILITY = ['agent_capability_bc_groups', 'agent_capability_decisions', 'agent_capability_proposals', 'agent_request_capabilities'];
const ORIGINAL_URL = process.env.DATABASE_URL || '';

interface Booted {
  sequelize: Sequelize;
  startBoard: () => Promise<void>;
  ensureBoardSchema: () => Promise<void>;
  libraryBoot: typeof import('../libraryBoot');
  app: import('express').Express;
}

/** A fresh module registry bound to `url`: its own sequelize, board readiness and Library readiness. */
async function boot(url: string): Promise<Booted> {
  jest.resetModules();
  process.env.DATABASE_URL = url;
  const { sequelize } = await import('../../config/database');
  const { startBoard } = await import('../boardBoot');
  const { ensureBoardSchema } = await import('../../db/ensureBoardSchema');
  const libraryBoot = await import('../libraryBoot');
  const express = (await import('express')).default;
  const { default: boardRoutes } = await import('../../routes/boardRoutes');
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use(boardRoutes);
  return { sequelize, startBoard, ensureBoardSchema: () => ensureBoardSchema(), libraryBoot, app };
}

const STRUCTURE_SQL = `
  SELECT 'column' AS kind, table_name::text AS tbl, column_name::text || ' ' || data_type || ' ' || is_nullable || ' ' || coalesce(column_default, '') AS def
    FROM information_schema.columns WHERE table_schema = 'public'
  UNION ALL SELECT 'index', tablename::text, indexname::text || ' ' || indexdef FROM pg_indexes WHERE schemaname = 'public'
  UNION ALL SELECT 'constraint', conrelid::regclass::text, conname::text || ' ' || pg_get_constraintdef(oid)
    FROM pg_constraint WHERE connamespace = 'public'::regnamespace
  UNION ALL SELECT 'trigger', tgrelid::regclass::text, tgname::text || ' ' || tgenabled::text || ' ' || pg_get_triggerdef(oid)
    FROM pg_trigger WHERE NOT tgisinternal AND tgrelid IN (SELECT oid FROM pg_class WHERE relnamespace = 'public'::regnamespace)
  UNION ALL SELECT 'function', '', proname::text || ' ' || md5(prosrc) FROM pg_proc WHERE pronamespace = 'public'::regnamespace
  UNION ALL SELECT 'sequence', '', sequence_name::text FROM information_schema.sequences WHERE sequence_schema = 'public'
  UNION ALL SELECT 'extension', '', extname::text || ' ' || extversion FROM pg_extension
  ORDER BY 1, 2, 3`;

type Row = { kind: string; tbl: string; def: string };
interface Snapshot { tables: string[]; structure: Row[]; rows: Record<string, { n: number; md5: string }> }

async function snapshot(db: Sequelize): Promise<Snapshot> {
  const [tableRows] = await db.query("SELECT table_name::text AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1");
  const tables = (tableRows as Array<{ t: string }>).map((r) => r.t).sort();
  const [raw] = await db.query(STRUCTURE_SQL);
  // Sorted here, not by the database's collation, so two databases always list the same structure in the same order.
  const key = (r: Row) => `${r.kind}\u0000${r.tbl}\u0000${r.def}`;
  const structure = (raw as Row[]).sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
  const rows: Snapshot['rows'] = {};
  for (const t of tables) {
    if (!/^[a-z_][a-z0-9_]*$/.test(t)) throw new Error(`unexpected table name ${t}`);
    const [r] = await db.query(`SELECT count(*)::int AS n, coalesce(md5(string_agg(x::text, '|' ORDER BY x::text)), '') AS md5 FROM "${t}" x`);
    rows[t] = (r as Array<{ n: number; md5: string }>)[0];
  }
  return { tables, structure, rows };
}

const only = (s: Snapshot, names: string[]): Snapshot => ({
  tables: s.tables.filter((t) => names.includes(t)),
  structure: s.structure.filter((r) => names.some((n) => r.tbl === n || r.tbl === `public.${n}`)),
  rows: Object.fromEntries(Object.entries(s.rows).filter(([t]) => names.includes(t))),
});

/** One JSON line saying exactly what was compared, so the CI log records it. */
function record(database: string, step: string, s: Snapshot): void {
  const count = (k: string) => s.structure.filter((r) => r.kind === k).length;
  // eslint-disable-next-line no-console
  console.log(JSON.stringify({ event: 'library_startup_compared', database, step, tables: s.tables.length, columns: count('column'),
    indexes: count('index'), constraints: count('constraint'), triggers: count('trigger'), functions: count('function'),
    sequences: count('sequence'), extensions: count('extension'), rows: Object.fromEntries(Object.entries(s.rows).map(([t, r]) => [t, r.n])) }));
}

/** The mounted board routes: 503 until the board started, then 401 (ready, and asking for a sign-in). */
async function boardAnswers(b: Booted): Promise<[number, number]> {
  const request = (await import('supertest')).default;
  return [(await request(b.app).get('/api/board/me')).status, (await request(b.app).get('/api/board/library/items')).status];
}

async function startAndCheck(b: Booted): Promise<void> {
  await b.startBoard();
  expect(b.libraryBoot.libraryProblemsNow()).toEqual([]);
  expect(b.libraryBoot.libraryReady()).toBe(true);
  expect(await boardAnswers(b)).toEqual([401, 401]);
}

/** CREATE and DROP DATABASE on the server's `postgres` database, one connection each (as the integration runner does). */
async function onServer(sql: string): Promise<void> {
  const admin = new URL(ORIGINAL_URL);
  admin.pathname = '/postgres';
  // The `pg` driver Sequelize already uses. The repository has no @types/pg, so the three methods used are declared here.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Client } = require('pg') as { Client: new (o: { connectionString: string; connectionTimeoutMillis: number }) => {
    connect(): Promise<void>; query(sql: string): Promise<unknown>; end(): Promise<void> } };
  const client = new Client({ connectionString: admin.toString(), connectionTimeoutMillis: 10_000 });
  await client.connect();
  try { await client.query(sql); } finally { await client.end(); }
}

const dbName = (url: string): string => decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
const outbound: string[] = [];

describeIfDb('Startup: the board server on an empty database and on main\'s board tables, started twice each', () => {
  // jest reads this block even when it is skipped, so nothing here may parse a missing URL.
  const second = HAS_DB ? `${dbName(ORIGINAL_URL)}_main`.slice(0, 63) : '';
  const secondUrl = HAS_DB ? (() => { const u = new URL(ORIGINAL_URL); u.pathname = `/${second}`; return u.toString(); })() : '';
  let library1: Snapshot | null = null;
  let capability1: Snapshot | null = null;

  beforeAll(async () => {
    if (!dbName(ORIGINAL_URL).startsWith('test')) throw new Error('refusing a database whose name does not start with "test"');
    if (!/^[a-z0-9_]{1,63}$/.test(second)) throw new Error('the second test database name must be a plain lower-case name');
    for (const mod of [http, https]) {
      const real = mod.request.bind(mod) as (...a: unknown[]) => http.ClientRequest;
      jest.spyOn(mod, 'request').mockImplementation(((...args: unknown[]) => {
        const o = args[0] as { hostname?: string; host?: string } | string | URL;
        const host = typeof o === 'string' ? new URL(o).hostname : o instanceof URL ? o.hostname : String(o.hostname ?? o.host ?? '');
        if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host)) outbound.push(host);
        return real(...args);
      }) as never);
    }
    await onServer(`DROP DATABASE IF EXISTS ${second}`);
    await onServer(`CREATE DATABASE ${second}`);
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    process.env.DATABASE_URL = ORIGINAL_URL;
    await onServer(`DROP DATABASE IF EXISTS ${second}`);
  });

  test('database 1 (empty): the first start creates the board and the Library; the second start changes nothing', async () => {
    const b = await boot(ORIGINAL_URL);
    try {
      const empty = await snapshot(b.sequelize);
      expect(empty.tables).toEqual([]);
      expect(await boardAnswers(b)).toEqual([503, 503]);

      await startAndCheck(b);
      const first = await snapshot(b.sequelize);
      record('empty', 'after start 1', first);
      expect(first.tables).toEqual([...BOARD, ...SCHOOL, ...CAPABILITY, ...LIBRARY].sort());
      expect(Object.values(only(first, CAPABILITY).rows).map((r) => r.n)).toEqual(CAPABILITY.map(() => 0));
      library1 = only(first, LIBRARY);
      capability1 = only(first, CAPABILITY);

      // Rows for the second start to keep: a Library share through the real store, and a board session.
      const { submitShare } = await import('../../services/library/libraryStore');
      await submitShare({ submitterEmail: 'kept@startup.test', idempotencyKey: 'startup-kept-1', itemId: null, checkResult: { blocked: false, findings: [] },
        share: { type: 'prompt', name: 'Kept across starts', fields: { description: 'Stays' }, files: [{ path: 'prompt.md', text: 'Keep this.' }] } });
      await b.sequelize.query("INSERT INTO board_sessions (email, expires_at) VALUES ('kept@startup.test', NOW() + interval '1 day')");
      const between = await snapshot(b.sequelize);
      expect(between.rows.library_versions.n).toBe(1);

      await startAndCheck(b);
      const again = await snapshot(b.sequelize);
      record('empty', 'after start 2', again);
      expect(again).toEqual(between);
    } finally {
      await b.sequelize.close();
    }
  });

  test('database 2 (main\'s board tables, new test database): start 1 keeps them and adds the Library; start 2 changes nothing', async () => {
    const b = await boot(secondUrl);
    try {
      expect((await snapshot(b.sequelize)).tables).toEqual([]);
      await b.ensureBoardSchema();
      await seedBoardRows(b.sequelize);
      const main = await snapshot(b.sequelize);
      record('main_board_tables', 'before start 1', main);
      expect(main.tables).toEqual([...BOARD, ...SCHOOL].sort());
      expect(Object.values(only(main, BOARD).rows).map((r) => r.n)).toEqual(BOARD.map(() => 1));
      expect(Object.values(only(main, SCHOOL).rows).map((r) => r.n)).toEqual(SCHOOL.map(() => 0));
      expect(await boardAnswers(b)).toEqual([503, 503]);

      await startAndCheck(b);
      const first = await snapshot(b.sequelize);
      record('main_board_tables', 'after start 1', first);
      expect(only(first, [...BOARD, ...SCHOOL])).toEqual(only(main, [...BOARD, ...SCHOOL]));
      expect(first.structure).toEqual(expect.arrayContaining(main.structure)); // nothing of main's was removed or changed
      expect(first.tables).toEqual([...BOARD, ...SCHOOL, ...CAPABILITY, ...LIBRARY].sort());
      expect(only(first, CAPABILITY).structure).toEqual(capability1?.structure);
      expect(library1).not.toBeNull();
      expect(only(first, LIBRARY).structure).toEqual(library1?.structure);

      await startAndCheck(b);
      const again = await snapshot(b.sequelize);
      record('main_board_tables', 'after start 2', again);
      expect(again).toEqual(first);
    } finally {
      await b.sequelize.close();
    }
  });

  test('no mail was sent and nothing was called outside this machine', () => {
    expect(mockMail).not.toHaveBeenCalled();
    expect(outbound).toEqual([]);
  });
});

/** One row in each of main's board tables (test values only). */
async function seedBoardRows(db: Sequelize): Promise<void> {
  await db.query("INSERT INTO board_bid_rubrics (bid_id, rubric, written_by) VALUES ('bid-1', CAST(:rubric AS JSONB), 'main@startup.test')",
    { replacements: { rubric: '{"test":true}' } });
  await db.query("INSERT INTO board_gov_decisions (project_id, decided_by) VALUES ('proj-1', 'main@startup.test')");
  await db.query("INSERT INTO board_signin_codes (email, state, code_hash, expires_at) VALUES ('main@startup.test', :state, :hash, NOW() + interval '10 minutes')",
    { replacements: { state: 'a'.repeat(32), hash: 'b'.repeat(64) } });
  await db.query("INSERT INTO board_sessions (email, expires_at) VALUES ('main@startup.test', NOW() + interval '30 days')");
  const [t] = await db.query(`INSERT INTO board_tickets (subject_type, subject_id, kind, bucket, todo_id, url, created_by)
    VALUES ('request', 'req-1', 'tool', '1', '2', 'https://example.test/todo/2', 'main@startup.test') RETURNING id`);
  await db.query('INSERT INTO board_ticket_events (ticket_id, event_key) VALUES (:id, :key)', { replacements: { id: (t as Array<{ id: string }>)[0].id, key: 'created' } });
}
