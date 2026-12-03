import crypto from 'crypto';
import type { Express } from 'express';
import { QueryTypes, type Sequelize } from 'sequelize';
import request, { type Response } from 'supertest';
import EXAMPLES from '../../../services/library/__tests__/fixtures/libraryCheckExamples.json';

/**
 * Helpers for libraryUnsafeShares.integration.test.ts (LB2.6, CC-20261201-hn2n). Integration tests only, after the D8
 * setup (db/__tests__/helpers/libraryPlatformSchema.ts). Nothing here imports the app, so loading this file never opens a
 * database connection before the D8 SQL error recorder is in place.
 *
 *   createBoardClient  real sign-in through POST /api/board/session/start and /verify (the code is read from the mocked
 *                      mail), and every Library response recorded (method, path, status, error_class, correlation id)
 *   libraryCounts      the row count of every Library table
 *   unsafeExamples     every BLOCKED example of the shared safety-check examples (libraryCheckExamples.json, the file the
 *                      board and the server both test against), with its fake secrets joined at run time
 *   largestSkill       a skill at exactly every size limit: 20 files, 262144 bytes of files, four 16384-byte fields
 *   offlinePartway     holds a lock on a second connection, waits until the request under test is stuck on it, then
 *                      terminates that request's database connection: the database goes away part way through
 */

export const LIBRARY_TABLES = ['library_items', 'library_versions', 'library_events', 'library_grants', 'library_installs'] as const;
export type Counts = Record<(typeof LIBRARY_TABLES)[number], number>;

export async function libraryCounts(db: Sequelize): Promise<Counts> {
  const select = LIBRARY_TABLES.map((t) => `(SELECT count(*)::int FROM ${t}) AS ${t}`).join(', ');
  return (await db.query<Counts>(`SELECT ${select}`, { type: QueryTypes.SELECT }))[0];
}

export interface Seen { method: string; path: string; status: number; errorClass: string | null; cid: string | null }
export type Auth = { Authorization: string };

/** Sign-in and calls through the mounted board routes. Each sign-in comes from its own address (X-Forwarded-For, with
 * trust proxy 1 as server.ts sets it), so the sign-in rate limit (5 a minute per address) never decides a test. */
export function createBoardClient(app: Express, codes: Map<string, string>) {
  const seen: Seen[] = [];
  let address = 0;

  async function signIn(email: string): Promise<Auth> {
    const ip = `10.26.${Math.floor(++address / 250)}.${address % 250}`;
    const state = crypto.randomBytes(16).toString('hex');
    codes.delete(email);
    const start = await request(app).post('/api/board/session/start').set('X-Forwarded-For', ip).send({ email, state });
    if (start.status !== 200 || !codes.get(email)) throw new Error(`sign-in start for a test person answered ${start.status} with no code`);
    const verify = await request(app).post('/api/board/session/verify').set('X-Forwarded-For', ip).send({ email, code: codes.get(email), state });
    if (verify.status !== 200) throw new Error(`sign-in verify for a test person answered ${verify.status}`);
    return { Authorization: `Bearer ${verify.body.token}` };
  }

  /** A real Promise (the request starts now), recorded when the path is a Library path. */
  async function call(auth: Auth | null, method: 'get' | 'post', path: string, body?: unknown, raw?: string): Promise<Response> {
    let r = request(app)[method](path);
    if (auth) r = r.set(auth);
    const res = raw !== undefined ? await r.set('Content-Type', 'application/json').send(raw) : body === undefined ? await r : await r.send(body as object);
    if (path.startsWith('/api/board/library') || path.startsWith('/api/board/track/library')) {
      seen.push({ method, path, status: res.status, errorClass: res.body?.error_class ?? null, cid: res.body?.correlationId ?? null });
    }
    return res;
  }
  return { signIn, call, seen };
}

// ---- Shares ----

let n = 0;
export const key = (label = 'k'): string => `${label}-${++n}-${Date.now() % 1000000}`.slice(0, 64);

export const prompt = (label: string, text = `Summarize ${label} in five bullets.`) => ({
  type: 'prompt' as const, name: `Prompt ${label}`,
  fields: { description: 'Summarize the week', expectedOutput: 'A short list', example: 'Five bullets', whyYouUseIt: 'Saves time' },
  files: [{ path: 'prompt.md', text }],
});

/** Plain lower-case words, exactly `size` bytes, a line break every 90 bytes. Matches no safety rule. */
export function filler(size: number): string {
  const words = 'the quick brown fox jumps over the lazy dog and keeps on running ';
  let out = '';
  while (out.length < size) out += (words.repeat(2).slice(0, 89) + '\n');
  return out.slice(0, size - 1) + 'x';
}

export const LIMITS = { files: 20, bytes: 262144, fieldBytes: 16384, descriptionChars: 300 } as const;

/** A skill at every limit at once. `extraBytes` adds that many bytes to the last file, to go one over. */
export function largestSkill(label: string, extraBytes = 0) {
  const name = `team-${label.toLowerCase().replace(/[^a-z0-9]/g, '')}`.padEnd(64, 'z').slice(0, 64);
  const header = `---\nname: ${name}\ndescription: ${filler(LIMITS.descriptionChars).replace(/\n/g, ' ')}\ndisable-model-invocation: true\n---\n`;
  const per = Math.floor(LIMITS.bytes / LIMITS.files);
  const files = [{ path: 'SKILL.md', text: header + filler(per + (LIMITS.bytes - per * LIMITS.files) - header.length) }];
  for (let i = 1; i < LIMITS.files; i++) files.push({ path: `part-${String(i).padStart(2, '0')}.md`, text: filler(per) });
  if (extraBytes) files[files.length - 1].text += 'y'.repeat(extraBytes);
  const field = filler(LIMITS.fieldBytes);
  return { type: 'skill' as const, name, fields: { description: field, howToUse: field, example: field, whyYouUseIt: field }, files };
}

// ---- The shared safety-check examples ----

type Example = { id: string; share: unknown; links?: string[]; expect: { blocked: boolean } };
const DATA = EXAMPLES as unknown as { secrets: Record<string, string[]>; examples: Example[] };
/** The fake secrets, joined at run time, so none is complete in git. */
export const SECRETS: string[] = Object.values(DATA.secrets).map((parts) => parts.join(''));
const SECRET_BY_KEY = Object.fromEntries(Object.entries(DATA.secrets).map(([k, parts]) => [k, parts.join('')]));

function expand(v: unknown): unknown {
  if (typeof v === 'string') {
    return v.replace(/\{\{secret:([a-z_]+)\}\}/g, (_, k: string) => SECRET_BY_KEY[k])
      .replace(/\{\{repeat:(\d+):([\s\S]*?)\}\}/g, (_, count: string, t: string) => t.repeat(Number(count)));
  }
  if (Array.isArray(v)) return v.map(expand);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [expand(k) as string, expand(x)]));
  return v;
}

/** Every example, blocked or not, with its fake secrets joined. LB3.4's parity test runs both checkers on each. */
export function allExamples(): Array<{ id: string; share: unknown; links?: string[]; blocked: boolean }> {
  return DATA.examples.map((e) => ({ id: e.id, share: expand(e.share), ...(e.links ? { links: e.links } : {}), blocked: e.expect.blocked }));
}

/** Every blocked example. `boardOnly` marks one blocked only by a link the board found while reading (L14): the server
 * never receives that list, so the board refuses it before sending (LB4.1 checks again before writing). */
export function unsafeExamples(): Array<[string, unknown, boolean]> {
  return DATA.examples.filter((e) => e.expect.blocked).map((e) => [e.id, expand(e.share), Boolean(e.links && e.links.length)]);
}

// ---- The database going away part way through a request ----

/**
 * Holds `holdSql` in a transaction on its own connection, starts `fire`, waits (at most 10 s) until a request in this
 * database is waiting on a lock, terminates that request's connection, and returns the response. Always releases.
 */
export interface PgClient {
  connect(): Promise<void>;
  query(sql: string, params?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
  end(): Promise<void>;
}
/** The `pg` driver Sequelize already uses. The repository has no @types/pg, so the few methods used are declared above. */
export function pgClient(connectionString: string): PgClient {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Client } = require('pg') as { Client: new (o: { connectionString: string; connectionTimeoutMillis: number }) => PgClient };
  return new Client({ connectionString, connectionTimeoutMillis: 10_000 });
}

export async function offlinePartway(url: string, holdSql: string, params: unknown[], fire: () => Promise<Response>): Promise<{ res: Response; terminated: boolean }> {
  const holder = pgClient(url);
  await holder.connect();
  try {
    await holder.query('BEGIN');
    await holder.query(holdSql, params);
    const pending = fire();
    let pid: number | null = null;
    for (let i = 0; i < 200 && pid === null; i++) {
      const r = await holder.query("SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND wait_event_type = 'Lock'");
      pid = r.rows[0] ? Number(r.rows[0].pid) : null;
      if (pid === null) await new Promise((done) => setTimeout(done, 50));
    }
    const terminated = pid !== null && Boolean((await holder.query('SELECT pg_terminate_backend($1) AS ok', [pid])).rows[0]?.ok);
    await holder.query('ROLLBACK');
    return { res: await pending, terminated };
  } finally {
    await holder.end();
  }
}
