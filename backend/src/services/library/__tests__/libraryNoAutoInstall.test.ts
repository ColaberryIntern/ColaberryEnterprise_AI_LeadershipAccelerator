jest.mock('../../../config/env', () => require('../../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
jest.mock('../../board/boardSessionService', () => ({ verifyBoardToken: jest.fn(), startSignIn: jest.fn(), verifySignIn: jest.fn(),
  sqlBoardSessionStore: { revokeSession: jest.fn() } }));
jest.mock('../../board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../board/boardIdentity', () => ({ resolveBoardIdentity: jest.fn() }));
jest.mock('../../board/boardGovService', () => ({ govContractsFor: jest.fn() }));
jest.mock('../../board/boardPeople', () => ({ requesterNames: async () => () => undefined }));

import fs from 'fs';
import path from 'path';
import ts from 'typescript';
import { z } from 'zod';
import boardRouter from '../../../routes/boardRoutes';
import * as LibrarySchemas from '../../../routes/board/boardLibrarySchemas';
import * as DecisionRoutes from '../../../routes/board/boardLibraryDecisionRoutes';
import * as InstallRoutes from '../../../routes/board/boardLibraryInstallRoutes';
import { LIBRARY_OBJECTS, LIBRARY_TABLES, libraryStatements, REQUIRED } from '../../../db/ensureLibrarySchema';
import { decideShare, DECISIONS, SQL as DECIDE_SQL, type DecideInput } from '../libraryDecide';
import type { LinkedPeople } from '../libraryPeople';
import { PULL_SQL } from '../libraryPull';
import { AUDIENCES, EVENT_KINDS, LIBRARY_TYPES, VERSION_STATUSES } from '../libraryTypes';
import { fakeDecideDb, resetDecideDb, state } from './fixtures/fakeDecideDb';

/**
 * LB4.3 (CC-20261201-hn2n): M0 Q2 is C, "nothing is added automatically" (execution contract M0-2, T10). No automatic
 * adding is built, and this suite proves the server has no path for it:
 *
 *   1  no Library table column, CHECK value or event kind, no Library route, and no request or response schema (field
 *      name, enum value or literal) carries a field for reaching everyone or adding automatically;
 *   2  approving (or any decision) writes no grant, no install row and no install change for anyone: the decision's SQL
 *      never touches library_grants or library_installs, and the only module that writes them (libraryInstalls.ts) is
 *      reached only from the board's own install routes, which a person's click calls (the board half is libnoautotest.js).
 *
 * REACH is deliberately wide ("everyone", "reach", "auto", "broadcast", "push to"). The one allowed hit is the Library GATE
 * value 'everyone' in libraryAccess.ts (who may OPEN the Library, LB2.3, M0 Q6), which is a setting read from the
 * environment, never a column, route or schema field, and never decides that anything is added: see ALLOWED below.
 */
/** True when a name, key, value, path or SQL text has a word for reaching everyone or adding automatically. Words are
 *  split at camelCase, snake_case and any other character, so forEach is "for each", not "reach". */
function reaches(text: string): boolean {
  const words = String(text).replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[^A-Za-z0-9]+/).map((w) => w.toLowerCase()).filter(Boolean);
  const joined = ` ${words.join(' ')} `;
  return words.some((w) => /^(everyone|everybody|reach\w*|auto\w*|broadcast\w*|subscribers?)$/.test(w))
    || /\s(every|for|to)\s(one|all|everyone)\s/.test(joined) || /\spush(ed)?\s(to|out|all)\s/.test(joined);
}
const REACH = { test: reaches };
const SRC = path.resolve(__dirname, '../../..');
const rel = (p: string): string => path.relative(SRC, p).split(path.sep).join('/');
const read = (p: string): string => fs.readFileSync(path.join(SRC, p), 'utf8');

/** Every .ts file under a folder of src, tests and fixtures left out. */
function sources(dir: string): string[] {
  const out: string[] = [];
  (function walk(d: string): void {
    for (const n of fs.readdirSync(d)) {
      const p = path.join(d, n);
      if (fs.statSync(p).isDirectory()) { if (n !== '__tests__' && n !== 'node_modules') walk(p); } else if (n.endsWith('.ts') && !n.endsWith('.d.ts')) out.push(rel(p));
    }
  })(path.join(SRC, dir));
  return out.sort();
}

// ---- Zod: every key, enum value and literal of a schema, however deep -------------------------------------------------

/** The parts of a zod 4 definition this walk reads. Each is optional: a definition only has the ones of its kind. */
interface ZodDefLike {
  type: string; shape?: Record<string, z.ZodType>; entries?: Record<string, string | number>; values?: unknown[];
  element?: z.ZodType; innerType?: z.ZodType; keyType?: z.ZodType; valueType?: z.ZodType; in?: z.ZodType; out?: z.ZodType;
  options?: z.ZodType[]; left?: z.ZodType; right?: z.ZodType; catchall?: z.ZodType;
}
const defOf = (s: z.ZodType): ZodDefLike => (s as unknown as { _zod: { def: ZodDefLike } })._zod.def;
const KNOWN_KINDS = new Set(['object', 'enum', 'literal', 'array', 'optional', 'nullable', 'default', 'record', 'pipe', 'union', 'intersection',
  'string', 'number', 'boolean', 'unknown', 'never', 'date', 'any']);

/** { names: field names, values: enum values and literals, kinds: definition kinds met }. */
function zodWords(schema: z.ZodType, out = { names: [] as string[], values: [] as string[], kinds: new Set<string>() }): typeof out {
  const d = defOf(schema);
  out.kinds.add(d.type);
  const next = [d.element, d.innerType, d.keyType, d.valueType, d.in, d.out, d.left, d.right, d.catchall, ...(d.options || [])];
  if (d.shape) for (const [k, v] of Object.entries(d.shape)) { out.names.push(k); next.push(v); }
  if (d.entries) out.values.push(...Object.values(d.entries).map(String));
  if (d.values) out.values.push(...d.values.map(String));
  for (const n of next) if (n) zodWords(n, out);
  return out;
}
/** Every exported zod schema of a module, by name. */
const schemasOf = (m: Record<string, unknown>): Array<[string, z.ZodType]> =>
  Object.entries(m).filter((e): e is [string, z.ZodType] => e[1] instanceof z.ZodType);

// ---- Express: every path the board router serves ----------------------------------------------------------------------

interface Layer { route?: { path: string; methods: Record<string, boolean> }; name?: string; handle?: { stack?: Layer[] } }
function routesOf(stack: Layer[], out: string[] = []): string[] {
  for (const l of stack) {
    if (l.route) for (const m of Object.keys(l.route.methods)) out.push(`${m.toUpperCase()} ${l.route.path}`);
    else if (l.handle && Array.isArray(l.handle.stack)) routesOf(l.handle.stack, out);
  }
  return out;
}
const boardRoutes = (): string[] => routesOf((boardRouter as unknown as { stack: Layer[] }).stack);

// ---- Source: identifiers, property names and SQL-like strings, comments left out -------------------------------------

/** Words a source file uses as names (identifiers, keys) and inside string literals that are code-like (SQL, keys). */
function codeWords(file: string): Array<{ word: string; line: number; kind: 'name' | 'string' }> {
  const sf = ts.createSourceFile(file, read(file), ts.ScriptTarget.ES2022, true);
  const out: Array<{ word: string; line: number; kind: 'name' | 'string' }> = [];
  const lineOf = (n: ts.Node): number => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  (function visit(n: ts.Node): void {
    if (ts.isIdentifier(n) || ts.isPrivateIdentifier(n)) out.push({ word: n.text, line: lineOf(n), kind: 'name' });
    else if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) {
      const t = n.text;
      // A plain-English message ("could not be reached") is not a field; a token, a path or SQL is.
      const codeLike = /^[\w:./@-]*$/.test(t) || /\b(SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|WHERE|VALUES|JOIN)\b/.test(t) || t.startsWith('/api/');
      if (codeLike) for (const w of t.split(/[^A-Za-z0-9_]+/).filter(Boolean)) out.push({ word: w, line: lineOf(n), kind: 'string' });
    }
    ts.forEachChild(n, visit);
  })(sf);
  return out;
}

/**
 * The only allowed REACH words in Library code: the gate value 'everyone' (and the type and list that name the gates) in
 * libraryAccess.ts. It answers "who may open the Library" (LB2.3), read from BOARD_LIBRARY_GATE, and is never stored,
 * routed or sent as a field. Anything else, anywhere, fails.
 */
const ALLOWED: Array<{ file: string; word: string }> = [{ file: 'services/library/libraryAccess.ts', word: 'everyone' }];

describe('M0 Q2 = C: no field for reaching everyone or adding automatically (T10)', () => {
  it('no Library table, column, CHECK value, index or trigger has one', () => {
    const sql = libraryStatements().join('\n');
    const columns = libraryStatements().filter((s) => /^\s*CREATE TABLE/.test(s)).flatMap((s) =>
      s.slice(s.indexOf('(') + 1).split('\n').map((l) => l.trim().split(/\s+/)[0]).filter((w) => /^[a-z_]+$/.test(w) && w !== 'CONSTRAINT'));
    expect(columns).toEqual(expect.arrayContaining(['approved_audience', 'version_id', 'last_change_number'])); // the parse really found columns
    expect(columns.filter((c) => REACH.test(c))).toEqual([]);
    expect(sql.split(/[^A-Za-z0-9_]+/).filter((w) => REACH.test(w))).toEqual([]);
    expect(LIBRARY_OBJECTS.filter((o) => REACH.test(JSON.stringify(o)))).toEqual([]);
    expect(Object.entries(REQUIRED).flatMap(([t, cs]) => [t, ...cs]).filter((w) => REACH.test(w))).toEqual([]);
    expect([...LIBRARY_TABLES]).toEqual(['library_items', 'library_versions', 'library_grants', 'library_installs', 'library_events']);
  });

  it('no Library route has one, and the Library routes are exactly the known ones', () => {
    const lib = boardRoutes().filter((r) => /library/i.test(r)).sort();
    expect(lib).toEqual([
      'GET /api/board/library/installs/status',
      'GET /api/board/library/items',
      'GET /api/board/library/items/:id',
      'GET /api/board/library/me',
      'GET /api/board/library/shares/mine',
      'GET /api/board/track/library/:versionId',
      'POST /api/board/library/installs/download',
      'POST /api/board/library/installs/state',
      'POST /api/board/library/shares',
      'POST /api/board/library/shares/:id/decide',
      'POST /api/board/library/shares/:id/withdraw',
      'POST /api/board/library/versions/:id/pull', // LB4.4: the Library approver's pull; it writes no grant or install (below)
    ]);
    expect(boardRoutes().filter((r) => REACH.test(r))).toEqual([]);
  });

  it('no request or response schema has a field, enum value or literal for it', () => {
    const all = [...schemasOf(LibrarySchemas), ...schemasOf(DecisionRoutes), ...schemasOf(InstallRoutes)];
    // Every schema the routes validate with is here (a new one exported from these modules joins automatically).
    expect(all.map(([n]) => n).sort()).toEqual(['DecideBody', 'DecideOut', 'DownloadBody', 'DownloadOut', 'ErrorOut', 'ItemOut', 'ItemsOut', 'ItemsQuery',
      'LibraryMeOut', 'LibraryTrackOut', 'MySharesOut', 'PullBody', 'PullOut', 'ShareBody', 'StateBody', 'StateOut', 'StatusOut', 'StatusQuery', 'SubmitOut',
      'WithdrawOut']); // PullBody, PullOut: LB4.4
    for (const [name, schema] of all) {
      const w = zodWords(schema);
      for (const k of w.kinds) expect(`${name}: ${k}`).toBe(`${name}: ${KNOWN_KINDS.has(k) ? k : 'a kind this walk does not read'}`);
      expect({ name, hits: [...w.names, ...w.values].filter((x) => REACH.test(x)) }).toEqual({ name, hits: [] });
    }
    // The walk really reads fields and values: the decision's own ones are found.
    const decide = zodWords(DecisionRoutes.DecideBody);
    expect(decide.names).toEqual(expect.arrayContaining(['decision', 'audience', 'expectedLiveVersionId']));
    expect(decide.values).toEqual(expect.arrayContaining(['approve', 'employees_and_interns']));
  });

  it('a decision is approve, send back or reject, and an audience is employees or employees and interns: nothing else', () => {
    expect([...DECISIONS]).toEqual(['approve', 'send_back', 'reject']);
    expect([...AUDIENCES]).toEqual(['employees', 'employees_and_interns']);
    for (const list of [DECISIONS, AUDIENCES, EVENT_KINDS, VERSION_STATUSES, LIBRARY_TYPES]) expect([...list].filter((x) => REACH.test(x))).toEqual([]);
  });

  it('no name or code-like string in any Library module, route or table definition has one (the gate value aside)', () => {
    const files = [...sources('services/library'), ...sources('routes/board').filter((f) => /Library|Track/.test(f)), 'db/ensureLibrarySchema.ts', 'boot/libraryBoot.ts'];
    expect(files).toEqual(expect.arrayContaining(['services/library/libraryDecide.ts', 'services/library/libraryInstalls.ts',
      'routes/board/boardLibraryInstallRoutes.ts', 'routes/board/boardLibrarySchemas.ts']));
    const hits = files.flatMap((f) => codeWords(f).filter((x) => REACH.test(x.word) && !ALLOWED.some((a) => a.file === f && a.word === x.word))
      .map((x) => `${f}:${x.line} ${x.kind} ${x.word}`));
    expect(hits).toEqual([]);
    // The allowance is used where it is meant, and only there.
    expect(codeWords('services/library/libraryAccess.ts').filter((x) => x.word === 'everyone').length).toBeGreaterThan(0);
  });
});

// ---- Approving adds nothing for anyone ------------------------------------------------------------------------------

const ALI = 'ali@example.test', SENDER = 'sam.sender@example.test';
const ITEM = '11111111-1111-4111-8111-111111111111', V = '22222222-2222-4222-8222-222222222222';
const SHA = 'b'.repeat(64);
const INSTALL_TABLES = /\blibrary_(grants|installs)\b|install_change/i;
const group = async (email: string): Promise<LinkedPeople> =>
  ({ clear: true, emails: [email], records: { enrollment: [], admin: [], lead: [], identity: [], member: [], person: [], outside: [] } });

/** fakeDecideDb, with every statement kept: the proof is what the decision sends, not what the fake understands. */
const sent: string[] = [];
const recording = {
  query: async (sql: string, options?: { replacements?: Record<string, unknown> }) => { sent.push(sql); return fakeDecideDb.query(sql, options); },
  transaction: <T>(work: (t: unknown) => Promise<T>) => fakeDecideDb.transaction(work),
};
const input = (o: Partial<DecideInput> = {}): DecideInput => ({ decider: { email: ALI, isApprover: true }, libraryApprovers: [ALI], versionId: V,
  decision: 'approve', decisionKey: 'noauto-key-1', sha256: SHA, expectedLiveVersionId: null, audience: 'employees', ...o });
const decide = (o: Partial<DecideInput> = {}) => decideShare(input(o), { db: recording as never, linkedPeople: group, log: () => undefined });

function waiting(): void {
  resetDecideDb(); sent.length = 0;
  state.items = [{ id: ITEM, type: 'skill', name: 'team-notes', live_version_id: null }];
  state.versions = [{ id: V, item_id: ITEM, sha256: SHA, status: 'submitted', submitter_email: SENDER, version_number: null, approved_audience: null,
    decision_note: null, decided_by_email: null }];
}

describe('M0 Q2 = C: approving adds nothing for anyone', () => {
  beforeEach(waiting);

  it.each(['employees', 'employees_and_interns'] as const)('happy: approve for %s makes it live and sends no grant, install or install change', async (audience) => {
    const out = await decide({ audience });
    expect(out).toMatchObject({ status: 'approved', liveVersionId: V, audience });
    expect(sent.length).toBeGreaterThan(3); // the decision really ran its statements
    expect(sent.filter((s) => INSTALL_TABLES.test(s))).toEqual([]);
    expect(state.events.map((e) => e.kind)).toEqual(['approved']);
    expect(Object.keys(state.events[0].detail).filter((k) => REACH.test(k))).toEqual([]);
  });

  it('idempotency: approving again with the same key, and every other decision, send no grant, install or install change', async () => {
    await decide(); await decide();
    waiting(); await decide({ decision: 'send_back', audience: null, note: 'Tighten the description' });
    waiting(); await decide({ decision: 'reject', audience: null, note: 'Not for the Library' });
    expect(sent.length).toBeGreaterThan(3);
    expect(sent.filter((s) => INSTALL_TABLES.test(s))).toEqual([]);
  });

  it('failure: a database error during approval rolls back and wrote nothing for anyone', async () => {
    state.failOn = 'event';
    await expect(decide()).rejects.toThrow('simulated database failure');
    expect(state.versions[0].status).toBe('submitted');
    expect(sent.filter((s) => INSTALL_TABLES.test(s))).toEqual([]);
  });

  it('boundary: an intern with management access (a board approver, not the Library approver) is refused before any statement', async () => {
    await expect(decide({ decider: { email: 'ian.intern@example.test', isApprover: true } })).rejects.toMatchObject({ errorClass: 'NotAllowed' });
    expect(sent).toEqual([]);
  });

  it('no decision statement can touch the install tables', () => {
    expect(Object.values(DECIDE_SQL).filter((s) => INSTALL_TABLES.test(s))).toEqual([]);
  });

  it('only libraryInstalls.ts writes grants or installs, and only the board install routes (a click on the board) reach it', () => {
    const all = sources('.');
    const WRITE = /\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+library_(grants|installs)\b/i;
    expect(all.filter((f) => WRITE.test(read(f)))).toEqual(['services/library/libraryInstalls.ts']);
    const importers = all.filter((f) => /from\s+'[./]*(services\/library\/|\.\/)libraryInstalls'/.test(read(f)) && f !== 'services/library/libraryInstalls.ts');
    expect(importers).toEqual(['routes/board/boardLibraryInstallRoutes.ts']);
    // In that file, the functions that write are called only inside request handlers (router.post), never at load or on a timer.
    const routes = read('routes/board/boardLibraryInstallRoutes.ts');
    expect(routes).not.toMatch(/setInterval|setTimeout|cron|schedule/i);
    const sf = ts.createSourceFile('r.ts', routes, ts.ScriptTarget.ES2022, true);
    const callers: string[] = [];
    (function visit(n: ts.Node, inside: string): void {
      let here = inside;
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.expression.getText(sf) === 'router') {
        here = `router.${n.expression.name.text} ${n.arguments[0] ? n.arguments[0].getText(sf) : ''}`;
      }
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && ['downloadVersion', 'reportState'].includes(n.expression.text)) callers.push(`${n.expression.text} in ${here}`);
      ts.forEachChild(n, (c) => visit(c, here));
    })(sf, 'module');
    expect(callers.sort()).toEqual(['downloadVersion in router.post `${BASE}/download`', 'reportState in router.post `${BASE}/state`']);
    // And nothing that starts by itself (boot, schedulers, cron jobs) imports any Library module that writes.
    const selfStarting = all.filter((f) => /^(boot|jobs|cron|workers|schedulers?)\//.test(f) || /Scheduler|Cron|Worker/.test(f));
    expect(selfStarting.filter((f) => /libraryInstalls|libraryDecide|libraryPull/.test(read(f)))).toEqual([]);
    // LB4.4: a pull writes no grant, install or install change for anyone, and names no replacement on anyone's computer.
    expect(Object.values(PULL_SQL).filter((s) => INSTALL_TABLES.test(s))).toEqual([]);
  });
});
