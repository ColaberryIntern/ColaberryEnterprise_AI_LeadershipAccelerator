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
import * as SchoolLibraryRoutes from '../../../routes/board/boardSchoolLibraryRoutes';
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
 * Attempt 2: banned words alone let an innocent name through (all_staff, allStaff), so the columns (LIBRARY_COLUMNS) and every
 * schema's fields (SCHEMA_FIELDS) are now EXACT lists, and the "only the install routes reach it" check lists every source
 * file that names the install module or its writers, whatever the import syntax (INSTALL_MODULE_USERS).
 * LB4.4 (carry-overs from LB4.3's regrade): a column added by ALTER TABLE counts as a column (N2); every schema's enum values
 * and literals are an exact list too (SCHEMA_VALUES, N5); and a Library route never builds, extends or merges a schema
 * inside a handler: it validates only with the exported schemas these lists cover (N6).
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
/** The SYNAPSE School Library (SE1.6, CC-20261205-sch1): its own table and routes, named exactly so neither grows unseen. */
const SCHOOL_LIBRARY_FILES = ['routes/board/boardSchoolLibraryRoutes.ts'];
const SCHOOL_LIBRARY_ROUTES = ['GET /api/board/school/library', 'GET /api/board/school/library/pending', 'GET /api/board/school/library/shares/:id',
  'POST /api/board/school/library/shares', 'POST /api/board/school/library/shares/:id/decide', 'POST /api/board/school/library/shares/:id/reverse'];
const SRC = path.resolve(__dirname, '../../..');
const rel = (p: string): string => path.relative(SRC, p).split(path.sep).join('/');
const read = (p: string): string => fs.readFileSync(path.join(SRC, p), 'utf8');

/**
 * LIBRARY_COLUMNS: the EXACT columns of each Library table, in the order the migration (ensureLibrarySchema.ts) creates them.
 * A column that is not here fails, whatever its name, so a reach column with an innocent name (all_staff) cannot slip in.
 * TO EXTEND (e.g. LB4.4's pull fields): add the column to its table here, with a one-line reason beside it.
 */
const LIBRARY_COLUMNS: Record<string, string[]> = {
  library_items: ['id', 'type', 'name', 'owner_email', 'live_version_id', 'created_at'],
  library_versions: ['id', 'item_id', 'version_number', 'envelope', 'sha256', 'check_result', 'submitter_email', 'idempotency_key', 'status',
    'approved_audience', 'decided_by_email', 'decided_at', 'decision_note', 'pulled_at', 'created_at'],
  library_grants: ['id', 'person_email', 'version_id', 'device_id', 'created_at'],
  library_installs: ['id', 'person_email', 'item_id', 'device_id', 'version_id', 'last_change_number', 'updated_at'],
  library_events: ['id', 'kind', 'item_id', 'version_id', 'actor_email', 'person_email', 'device_id', 'change_id', 'change_number', 'detail', 'created_at'],
};

/** { table: [columns] } from the CREATE TABLE statements, split at top-level commas (so two columns on one line are both seen). */
function tableColumns(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const s of libraryStatements().filter((x) => /^\s*CREATE TABLE/.test(x))) {
    const table = (s.match(/CREATE TABLE IF NOT EXISTS (\w+)/) || [])[1] || '?';
    const body = s.slice(s.indexOf('(') + 1, s.lastIndexOf(')'));
    const parts: string[] = [];
    let depth = 0, cur = '';
    for (const ch of body) {
      if (ch === '(') depth++;
      if (ch === ')') depth--;
      if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; } else cur += ch;
    }
    parts.push(cur);
    out[table] = parts.map((p) => p.trim().split(/\s+/)[0]).filter((w) => w && w.toUpperCase() !== 'CONSTRAINT');
  }
  // LB4.3 carry-over (N2): a column can also arrive by ALTER TABLE, as its own statement or inside a DO block or a function.
  // ADD [COLUMN] [IF NOT EXISTS] c joins its table's list (so it must be on LIBRARY_COLUMNS too); any other change to a
  // Library table (DROP, RENAME, ALTER COLUMN, ADD CONSTRAINT...) is listed as "ALTER: <clause>", which no list allows.
  for (const s of libraryStatements()) {
    for (const [, table, rest] of s.matchAll(/ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?"?(\w+)"?\s+([^;]*)/gi)) {
      if (!/^library_/i.test(table)) continue;
      const key = table.toLowerCase();
      for (const clause of topLevelParts(rest)) {
        const add = clause.match(/^ADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?"?(\w+)"?/i);
        const col = add && !/^(CONSTRAINT|PRIMARY|UNIQUE|CHECK|FOREIGN|EXCLUDE)$/i.test(add[1]) ? add[1] : null;
        (out[key] = out[key] || []).push(col || `ALTER: ${clause.replace(/\s+/g, ' ').slice(0, 80)}`);
      }
    }
  }
  return out;
}
/** Split SQL at commas outside parentheses, trimmed, empty parts left out. */
function topLevelParts(sql: string): string[] {
  const parts: string[] = [];
  let depth = 0, cur = '';
  for (const ch of sql) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; } else cur += ch;
  }
  parts.push(cur);
  return parts.map((p) => p.trim()).filter(Boolean);
}

/**
 * SCHEMA_FIELDS: the EXACT field names (every level) of each request and response schema the Library routes validate with.
 * TO EXTEND (e.g. LB4.4's replacement version and "used by"): add the field to its schema here, with a one-line reason.
 */
const FINDING = ['file', 'level', 'line', 'rule']; // a safety check finding (LB2.2), inside check / findings
const SCHEMA_FIELDS: Record<string, string[]> = Object.fromEntries(Object.entries({
  DecideBody: ['audience', 'decision', 'decisionKey', 'expectedLiveVersionId', 'note', 'sha256'],
  DecideOut: ['audience', 'itemId', 'liveVersionId', 'replayed', 'status', 'versionId', 'versionNumber'],
  DownloadBody: ['deviceId', 'itemId', 'versionId'],
  DownloadOut: ['envelope', 'itemId', 'name', 'sha256', 'type', 'versionId', 'versionNumber'],
  ErrorOut: ['correlationId', 'error', 'error_class', 'findings', 'lastChangeNumber', 'limit', 'resetsAt', ...FINDING],
  ItemOut: ['approvedAt', 'audience', 'author', 'fields', 'files', 'id', 'name', 'path', 'sha256', 'text', 'type', 'usedBy', 'versionId', 'versionNumber'],
  ItemsOut: ['approvedAt', 'audience', 'author', 'description', 'id', 'items', 'mine', 'name', 'page', 'pageSize', 'pages', 'total', 'type', 'usedBy',
    'versionId', 'versionNumber'],
  ItemsQuery: ['page', 'type'],
  LibraryMeOut: ['audiences', 'canUse', 'dailyLimit', 'resetsAt', 'role', 'sharesToday'],
  LibraryTrackOut: ['audience', 'audienceDefault', 'blocked', 'check', 'decidedAt', 'expectedLiveVersionId', 'fields', 'files', 'findings', 'fromName',
    'id', 'itemId', 'kind', 'live', 'name', 'note', 'path', 'sha256', 'status', 'submittedAt', 'text', 'type', 'update', 'versionId', 'versionNumber', ...FINDING],
  MySharesOut: ['blocked', 'check', 'decidedAt', 'findings', 'id', 'itemId', 'name', 'reason', 'shares', 'status', 'submittedAt', 'type', 'versionNumber', ...FINDING],
  // LB4.4: the approver's Pull. The body is the exact version (sha256), a required reason and a replay key; the answer is
  // what became live (the newest earlier approved version, or none) and the audience it was approved for. Nobody's name.
  PullBody: ['pullKey', 'reason', 'sha256'],
  PullOut: ['audience', 'itemId', 'liveVersionId', 'outcome', 'replacement', 'replayed', 'status', 'versionId', 'versionNumber'],
  ShareBody: ['boardCheck', 'fields', 'files', 'idempotencyKey', 'itemId', 'name', 'path', 'share', 'text', 'type'],
  StateBody: ['changeId', 'changes', 'deviceId', 'itemId', 'number', 'versionId'],
  StateOut: ['received'],
  // LB4.4: replacements names, for a pulled version only, the version live in its item now if this person may see it (C8),
  // so the board can offer it. The record's keys are version ids (data, not fields).
  StatusOut: ['replacements', 'versionId', 'versionNumber', 'versions'],
  StatusQuery: ['device', 'versions'],
  SubmitOut: ['blocked', 'check', 'dailyLimit', 'findings', 'itemId', 'replayed', 'resetsAt', 'sha256', 'sharesToday', 'status', 'versionId', ...FINDING],
  WithdrawOut: ['id', 'replayed', 'status'],
}).map(([k, v]) => [k, [...v].sort()]));

/**
 * SCHEMA_VALUES (LB4.3 carry-over N5): the EXACT enum values and literals (every level) of each schema above. A new value
 * with an innocent name ('approve_all' on a decision) fails, not only a banned word.
 * TO EXTEND: add the value to its schema here, with a one-line reason.
 */
const AUD = ['employees', 'employees_and_interns']; // who an approved version is for (C8)
const TYPE = ['prompt', 'skill']; // the two Library item types
const STATUS = ['approved', 'pulled', 'rejected', 'sent_back', 'submitted', 'withdrawn']; // a version's status (VERSION_STATUSES)
const LEVEL = ['block', 'warn']; // a safety check finding's level (LB2.2)
const SCHEMA_VALUES: Record<string, string[]> = Object.fromEntries(Object.entries({
  DecideBody: ['approve', 'reject', 'send_back', ...AUD], // the three decisions (DECISIONS) and the audience
  DecideOut: [...STATUS, ...AUD],
  DownloadBody: [], DownloadOut: TYPE,
  ErrorOut: ['ContentChanged', 'DailyLimit', 'IdempotencyConflict', 'IdentityUnclear', 'InstallConflict', 'Invalid', 'LibraryBusy', 'LibraryClosed',
    'LibraryFailed', 'LibraryUnavailable', 'LiveVersionChanged', 'NameTaken', 'NotAllowed', 'NotFound', 'NotPullable', 'NotWaiting', 'OwnShare',
    'ShareBlocked', 'TooLarge', 'FieldsMissing', 'NameInvalid', 'NameChanged', 'TooFast', ...LEVEL], // LIBRARY_ERROR_CLASSES (C10; NotPullable: LB4.4; the last four: tool-standard gaps) and the findings a refusal carries
  ItemOut: [...AUD, ...TYPE], ItemsOut: [...AUD, ...TYPE], ItemsQuery: TYPE,
  LibraryMeOut: ['boardApprover', 'employee', 'intern', 'libraryApprover', 'unknown', ...AUD], // LIBRARY_ROLES and the audiences they see
  LibraryTrackOut: ['library', ...STATUS, ...AUD, ...TYPE, ...LEVEL], // kind: 'library' (the tracker's row kind)
  MySharesOut: [...STATUS, ...TYPE, ...LEVEL],
  PullBody: [], // LB4.4: no enum: the version is in the path, the body is its sha256, a reason and a replay key
  PullOut: ['lookup_unclear', 'no_earlier', 'not_live', 'own_replacement', 'own_version', 'restored', 'pulled', ...AUD], // LB4.4: PULL_OUTCOME_VALUES, status 'pulled'
  ShareBody: TYPE, StateBody: [], StateOut: [], StatusQuery: [],
  StatusOut: ['not_pulled', 'pulled', 'unknown'], // a version's pull state on the board (LB4.1)
  SubmitOut: [...STATUS, ...LEVEL], WithdrawOut: ['withdrawn'],
}).map(([k, v]) => [k, [...new Set(v)].sort()]));

/** Every .ts and .js source file in src (tests, fixtures and type declarations left out), sorted. */
function allCode(): string[] {
  const out: string[] = [];
  (function walk(d: string): void {
    for (const n of fs.readdirSync(d)) {
      const p = path.join(d, n);
      if (fs.statSync(p).isDirectory()) { if (n !== '__tests__' && n !== 'node_modules') walk(p); }
      else if (/\.(ts|js|cjs|mjs)$/.test(n) && !n.endsWith('.d.ts') && !/\.test\.(ts|js)$/.test(n)) out.push(rel(p));
    }
  })(SRC);
  return out.sort();
}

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
  it('every Library table has exactly the listed columns (LIBRARY_COLUMNS), and none has one', () => {
    const sql = libraryStatements().join('\n');
    expect(tableColumns()).toEqual(LIBRARY_COLUMNS);
    const columns = Object.values(tableColumns()).flat();
    expect(columns.filter((c) => REACH.test(c))).toEqual([]);
    expect(sql.split(/[^A-Za-z0-9_]+/).filter((w) => REACH.test(w))).toEqual([]);
    expect(LIBRARY_OBJECTS.filter((o) => REACH.test(JSON.stringify(o)))).toEqual([]);
    expect(Object.entries(REQUIRED).flatMap(([t, cs]) => [t, ...cs]).filter((w) => REACH.test(w))).toEqual([]);
    expect([...LIBRARY_TABLES]).toEqual(['library_items', 'library_versions', 'library_grants', 'library_installs', 'library_events']);
    // No other source file changes a Library table: ensureLibrarySchema.ts (read above, ALTERs included) is the only place.
    expect(allCode().filter((f) => f !== 'db/ensureLibrarySchema.ts' && /ALTER\s+TABLE\s+(IF\s+EXISTS\s+)?(ONLY\s+)?"?library_/i.test(read(f)))).toEqual([]);
  });
});

describe('M0 Q2 = C: the Library routes validate only with the listed schemas (T10)', () => {
  it('every Library route validates with an exported schema above: none is built, extended or merged inside a function (N6)', () => {
    const exported = new Set([...schemasOf(LibrarySchemas), ...schemasOf(DecisionRoutes), ...schemasOf(InstallRoutes)].map(([n]) => n));
    // The SYNAPSE School Library (SE1.6, CC-20261205-sch1) is a SEPARATE system on its own table, named here on purpose and
    // held to Q2 = C by its own describe block at the end of this file; this walk stays on the staff Library's files.
    expect(sources('routes/board').filter((f) => /Library/.test(f) && /School/.test(f))).toEqual(SCHOOL_LIBRARY_FILES);
    const files = sources('routes/board').filter((f) => /Library/.test(f) && !SCHOOL_LIBRARY_FILES.includes(f));
    expect(files).toEqual(['routes/board/boardLibraryDecisionRoutes.ts', 'routes/board/boardLibraryInstallRoutes.ts',
      'routes/board/boardLibraryRoutes.ts', 'routes/board/boardLibrarySchemas.ts']);
    // A schema helper a top-level schema calls (its result is walked as part of that schema). TO EXTEND: add "<file> <name>".
    const HELPERS = ['routes/board/boardLibrarySchemas.ts Text'];
    // Validated with something that is not an exported schema. Id: a version id (a uuid string), no field or value.
    const PARSE_OK = ['routes/board/boardLibraryInstallRoutes.ts Id'];
    const CHANGE = /^(extend|safeExtend|merge|pick|omit|partial|required|passthrough|strip|catchall|and|or|transform|refine|superRefine|pipe|array|nullable|optional)$/;
    const built: string[] = [], parsed: string[] = [];
    for (const f of files) {
      const sf = ts.createSourceFile(f, read(f), ts.ScriptTarget.ES2022, true);
      (function visit(n: ts.Node, fn: string | null): void {
        let here = fn;
        if (ts.isFunctionLike(n)) here = ts.isVariableDeclaration(n.parent) && ts.isVariableStatement(n.parent.parent.parent) && n.parent.parent.parent.parent === sf
          ? `${f} ${n.parent.name.getText(sf)}` : `${f} <function>`;
        if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
          const name = n.expression.name.text, recv = n.expression.expression.getText(sf);
          if (here && !HELPERS.includes(here) && (recv === 'z' || CHANGE.test(name))) built.push(`${f}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1} ${n.getText(sf).slice(0, 70)}`);
          if (/^(safe)?[pP]arse(Async)?$/.test(name)) parsed.push(`${f} ${recv}`);
        }
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'sendValidated' && n.arguments[1]) parsed.push(`${f} ${n.arguments[1].getText(sf)}`);
        ts.forEachChild(n, (c) => visit(c, here));
      })(sf, null);
    }
    expect(built).toEqual([]);
    expect(parsed.length).toBeGreaterThan(15); // the walk really sees the routes' validation
    expect([...new Set(parsed.filter((p) => !exported.has(p.split(' ')[1]) && !PARSE_OK.includes(p)))]).toEqual([]);
  });
});

describe('M0 Q2 = C: no route, schema field or value for reaching everyone (T10)', () => {
  it('no Library route has one, and the Library routes are exactly the known ones', () => {
    const lib = boardRoutes().filter((r) => /library/i.test(r) && !SCHOOL_LIBRARY_ROUTES.includes(r)).sort();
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
    // Every field of every schema, however deep, is on the exact list: a field with an innocent name (allStaff) fails too.
    expect(Object.fromEntries(all.map(([n, s]) => [n, [...new Set(zodWords(s).names)].sort()]))).toEqual(SCHEMA_FIELDS);
    // And every enum value and literal (N5): an exact list per schema, so an innocent new value fails too.
    expect(Object.fromEntries(all.map(([n, s]) => [n, [...new Set(zodWords(s).values)].sort()]))).toEqual(SCHEMA_VALUES);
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
    // Whatever the syntax (import "…", import '…', require(…), import(…), a re-export), a file that loads the install module
    // names it. So EVERY backend source file (.ts and .js, tests aside) that mentions it, or one of its writers, is listed here.
    // INSTALL_MODULE_USERS: the exact list. TO EXTEND: add the file with the reason a person's click (not a timer, a boot step or
    // a decision) is what reaches it.
    const code = allCode();
    expect(code.length).toBeGreaterThan(500); // the walk really covers the backend
    const INSTALL_MODULE_USERS = ['routes/board/boardLibraryInstallRoutes.ts']; // the three install routes the board calls on a click
    expect(code.filter((f) => /libraryInstalls/.test(read(f)) && f !== 'services/library/libraryInstalls.ts')).toEqual(INSTALL_MODULE_USERS);
    expect(code.filter((f) => /\b(downloadVersion|reportState|pullStatus)\b/.test(read(f))))
      .toEqual(['routes/board/boardLibraryInstallRoutes.ts', 'services/library/libraryInstalls.ts']);
    // The same for the install tables: only the schema, the install module and the "used by" count read or write them.
    expect(code.filter((f) => /\blibrary_(grants|installs)\b/.test(read(f))))
      .toEqual(['db/ensureLibrarySchema.ts', 'services/library/libraryInstalls.ts', 'services/library/libraryRead.ts']);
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

/**
 * SE1.6 (CC-20261205-sch1): the SYNAPSE School Library is held to the same Q2 = C rule. A batch or Global (mentor- or
 * Ali-approved) share is only VISIBLE in a student's Library; nothing is ever added to anyone's machine except by their own
 * click in SYNAPSE (the board-side install routine). Ali decided the Global scope on 2026-12-05 (M0: "mentors approve
 * Global library shares, Ali can override"); this block proves it adds nothing automatically.
 */
describe('M0 Q2 = C: the SYNAPSE School Library adds nothing automatically either', () => {
  it('its routes are exactly the known ones and none has a word for reaching everyone', () => {
    expect(boardRoutes().filter((r) => r.includes('/api/board/school/library')).sort()).toEqual([...SCHOOL_LIBRARY_ROUTES].sort());
    expect(SCHOOL_LIBRARY_ROUTES.filter((r) => REACH.test(r))).toEqual([]);
  });
  it('its schemas have no field, enum value or literal for it', () => {
    const all = schemasOf(SchoolLibraryRoutes);
    expect(all.map(([n]) => n).sort()).toEqual(['DecideBody', 'LibraryOut', 'PendingOut', 'ReverseBody', 'SchoolShareBody', 'ShareOut']);
    for (const [name, schema] of all) {
      const w = zodWords(schema);
      expect({ name, hits: [...w.names, ...w.values].filter((x) => REACH.test(x)) }).toEqual({ name, hits: [] });
    }
  });
  it('its code never writes a grant, an install or an install change, and never reaches the install module', () => {
    for (const f of ['services/board/schoolLibrary.ts', ...SCHOOL_LIBRARY_FILES]) {
      expect({ f, installs: INSTALL_TABLES.test(read(f)), module: /libraryInstalls|downloadVersion|reportState/.test(read(f)) }).toEqual({ f, installs: false, module: false });
    }
  });
});
