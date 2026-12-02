/**
 * The Library safety check on the server (LB2.2, CC-20261201-hn2n): spec section 5, load-time-risks.md L1 to L20 and
 * P1 to P5, C9. Pure: no database, no network, no logging.
 *
 * This is the line-for-line twin of the board's extension/libcheck.js. Both read byte-identical rules
 * (libraryRules.json here, librules.json on the board; the board's package.py refuses to build if they differ), and
 * both must give the same result for every example in __tests__/fixtures/libraryCheckExamples.json. The board runs its
 * copy so a blocked share is never sent. The server runs this one again before saving, and this answer is the one
 * that counts: the board's result is never trusted.
 *
 * A finding names a file (or `field:<name>`, or `name`), a line and a rule code, and NEVER the matched text, so a
 * secret cannot leak through a result, a log or an error. Counts and sizes are checked first; if any is over, no
 * pattern reads the text. Patterns have fixed limits (no unbounded or nested repeat, enforced in compile()).
 * Any error at all becomes a refusal (`check_failed`), never a pass.
 *
 * Unicode: \p{Cn} (unassigned) follows the running Node's Unicode tables (Node 20 in production), so a character
 * assigned in a newer Unicode version can be refused on one side and allowed on the other. The server decides.
 * Passing means "nothing known was found". It never means the item is safe; an approver reads every file.
 */
import RULES from './libraryRules.json';
import type { CheckResult, ShareInput } from './libraryTypes';

type Level = 'block' | 'warn';
type Context = 'skill' | 'prompt' | 'field' | 'path';
type Finding = CheckResult['findings'][number];
type Add = (file: string, line: number, rule: string, level: Level) => void;

/** The rules file's shape. Everything is checked again in compile(), because a rules object can come from a test. */
export interface LibraryRules {
  limits: Record<string, number>;
  fields: { skill: string[]; prompt: string[] };
  extensions: string[];
  skillSettings: string[];
  skillName: string;
  reservedNames: string[];
  deviceName: string;
  pathPart: string;
  reservedFiles: string[];
  reservedFolders: string[];
  patterns: Array<{ id: string; code: string; level: string; in: string[]; pattern: string; flags?: string }>;
}
interface Compiled {
  L: Record<string, number>;
  patterns: Array<{ code: string; level: Level; in: Context[]; re: RegExp }>;
  fields: { skill: string[]; prompt: string[] };
  extensions: string[];
  skillSettings: string[];
  reservedNames: string[];
  reservedFiles: string[];
  reservedFolders: string[];
  skillName: RegExp;
  deviceName: RegExp;
  pathPart: RegExp;
  hidden: RegExp;
}

export const LIBRARY_RULES: LibraryRules = RULES as LibraryRules;
const LEVELS: readonly string[] = ['block', 'warn'];
const CONTEXTS: readonly string[] = ['skill', 'prompt', 'field', 'path'];
const LIMITS = ['files', 'bytes', 'fieldBytes', 'nameChars', 'pathChars', 'pathParts', 'descriptionChars', 'findings'];

/** UTF-8 size of a text. */
const bytes = (s: string): number => Buffer.byteLength(s, 'utf8');
const str = (v: unknown, what: string): string => { if (typeof v !== 'string') throw new TypeError(`${what} is not text`); return v; };

/** Checks the rules themselves and compiles them. Throws on anything missing or unsafe (fail closed). */
export function compile(rules: LibraryRules): Compiled {
  const r = (rules || {}) as Partial<LibraryRules>;
  const L = r.limits || {};
  for (const k of LIMITS) if (!Number.isInteger(L[k]) || L[k] < 1) throw new Error(`limit ${k} is missing`);
  for (const k of ['extensions', 'skillSettings', 'reservedNames', 'reservedFiles', 'reservedFolders'] as const) {
    const list = r[k];
    if (!Array.isArray(list) || !list.length) throw new Error(`${k} is missing`);
  }
  if (!r.fields || !Array.isArray(r.fields.skill) || !Array.isArray(r.fields.prompt)) throw new Error('fields are missing');
  if (!Array.isArray(r.patterns) || !r.patterns.length) throw new Error('patterns are missing');
  const patterns = r.patterns.map((p) => {
    if (!p || !p.code || !LEVELS.includes(p.level) || !Array.isArray(p.in) || !p.in.every((c) => CONTEXTS.includes(c))) throw new Error(`pattern ${p && p.id} is malformed`);
    const src = str(p.pattern, `pattern ${p.id}`);
    // Fixed limits: no unbounded repeat and no repeated group, so a pattern cannot run away on long text.
    if (/(?<!\\)[+*]|\{\d+,\}|\)\{/.test(src)) throw new Error(`pattern ${p.id} has an unbounded or nested repeat`);
    if (p.flags !== undefined && p.flags !== 'i') throw new Error(`pattern ${p.id} has flags other than i`);
    return { code: p.code, level: p.level as Level, in: p.in as Context[], re: new RegExp(src, 'gmu' + (p.flags || '')) };
  });
  return {
    L, patterns,
    fields: { skill: r.fields.skill, prompt: r.fields.prompt },
    extensions: r.extensions!.map((e) => e.toLowerCase()),
    skillSettings: r.skillSettings!,
    reservedNames: r.reservedNames!,
    reservedFiles: r.reservedFiles!.map((e) => e.toLowerCase()),
    reservedFolders: r.reservedFolders!.map((e) => e.toLowerCase()),
    skillName: new RegExp(str(r.skillName, 'skillName'), 'u'),
    deviceName: new RegExp(str(r.deviceName, 'deviceName'), 'iu'),
    pathPart: new RegExp(str(r.pathPart, 'pathPart'), 'u'),
    hidden: patternByCode(patterns, 'hidden_character'),
  };
}
function patternByCode(patterns: Compiled['patterns'], code: string): RegExp {
  const p = patterns.find((x) => x.code === code);
  if (!p) throw new Error(`pattern ${code} is missing`);
  return new RegExp(p.re.source, 'u');
}

/** Line number (1-based) of a character offset, from the sorted offsets where lines start. */
function lineAt(starts: number[], at: number): number {
  let lo = 0, hi = starts.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= at) lo = mid; else hi = mid - 1; }
  return lo + 1;
}
function lineStarts(text: string): number[] {
  const out = [0];
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) out.push(i + 1);
  return out;
}

/** Every pattern for this context over one text: at most one finding per rule per line. */
function scan(C: Compiled, text: string, label: string, context: Context, add: Add): void {
  if (!text) return;
  const starts = lineStarts(text);
  for (const p of C.patterns) {
    if (!p.in.includes(context)) continue;
    p.re.lastIndex = 0;
    let last = -1;
    for (const m of text.matchAll(p.re)) {
      const line = lineAt(starts, m.index ?? 0);
      if (line !== last) add(label, line, p.code, p.level);
      last = line;
    }
  }
}

/** A path's problem code, or '' when it is a plain relative path the Library may hold. */
function pathProblem(C: Compiled, p: string, i: number, all: string[]): string {
  if (C.hidden.test(p)) return 'hidden_character';
  if (/[^\x20-\x7e]/.test(p)) return 'path_lookalike';
  const parts = p.split('/');
  if (p.length > C.L.pathChars || parts.length > C.L.pathParts) return 'path_invalid';
  // '.' and '..' end with a dot, so they are refused here too, with a part that has a drive, a stream or a space.
  if (parts.some((x) => !C.pathPart.test(x) || x.endsWith('.'))) return 'path_invalid';
  if (parts.some((x) => x.startsWith('.'))) return 'reserved_path';
  if (parts.some((x) => C.deviceName.test(x.split('.')[0]))) return 'path_reserved';
  if (parts.some((x) => C.reservedFiles.includes(x.toLowerCase()))) return 'reserved_path';
  if (parts.slice(0, -1).some((x) => C.reservedFolders.includes(x.toLowerCase()))) return 'reserved_path';
  const last = parts[parts.length - 1].toLowerCase();
  if (!C.extensions.some((e) => last.endsWith(e) && last.length > e.length)) return 'file_type';
  if (last === 'skill.md' && p !== 'SKILL.md') return 'one_skill_file';
  if (all.findIndex((q) => q.toLowerCase() === p.toLowerCase()) !== i) return 'path_duplicate';
  return '';
}

/**
 * The skill settings block (L3 to L8, L16, L17): only `name`, `description` and `disable-model-invocation: true`, each
 * on one line, once, with a plain or quoted value. Anything YAML could read another way is `settings_unreadable`.
 */
function settings(C: Compiled, text: string, name: string, add: Add): void {
  const lines = text.split('\n');
  if (lines[0] !== '---') return add('SKILL.md', 1, 'settings_unreadable', 'block');
  const end = lines.indexOf('---', 1);
  if (end === -1) return add('SKILL.md', 1, 'settings_unreadable', 'block');
  const seen: Record<string, { v: string; plain: boolean; line: number }> = {};
  for (let n = 1; n < end; n++) {
    const line = lines[n];
    if (line === '') continue;
    const m = line.match(/^([a-z][a-z0-9-]{0,63}):(?: (.*))?$/);
    if (!m || /\t/.test(line) || seen[m[1]] !== undefined) { add('SKILL.md', n + 1, 'settings_unreadable', 'block'); continue; }
    const v = value((m[2] || '').replace(/ +$/, ''));
    if (v === null) { add('SKILL.md', n + 1, 'settings_unreadable', 'block'); continue; }
    seen[m[1]] = { v, plain: !/^["']/.test(m[2] || ''), line: n + 1 };
    if (!C.skillSettings.includes(m[1])) add('SKILL.md', n + 1, 'field_not_allowed', 'block');
  }
  const dmi = seen['disable-model-invocation'];
  if (!dmi || !dmi.plain || dmi.v !== 'true') add('SKILL.md', dmi ? dmi.line : 1, 'must_be_manual', 'block');
  if (!seen.name || seen.name.v !== name) add('SKILL.md', seen.name ? seen.name.line : 1, 'name_mismatch', 'block');
  if (seen.description && [...seen.description.v].length > C.L.descriptionChars) add('SKILL.md', seen.description.line, 'description_length', 'block');
}
/** One value on one line: plain, "double" (no escapes) or 'single' ('' for a quote). null when it is anything else. */
function value(raw: string): string | null {
  if (raw === '') return null;
  if (raw[0] === '"') { const m = raw.match(/^"([^"\\]*)"$/); return m ? m[1] : null; }
  if (raw[0] === "'") { const m = raw.match(/^'((?:[^']|'')*)'$/); return m ? m[1].replace(/''/g, "'") : null; }
  if (/^[-?:,[\]{}#&*!|>%@`]/.test(raw) || /: | #|:$/.test(raw)) return null;
  return raw;
}

/** The name a person gives a share: for a skill, the folder and settings name (L15, L16). */
function nameRules(C: Compiled, share: ShareInput, add: Add): void {
  const name = share.name;
  if (share.type === 'prompt') {
    if (!name.trim() || [...name].length > C.L.nameChars) add('name', 0, 'name_format', 'block');
    return;
  }
  if (!name.startsWith('team-')) add('name', 0, 'name_prefix', 'block');
  else if (!C.skillName.test(name)) add('name', 0, 'name_format', 'block');
  const bare = name.replace(/^team-/, '');
  if (C.reservedNames.includes(name) || C.reservedNames.includes(bare) || name.split('-').some((x) => C.deviceName.test(x))) add('name', 0, 'name_reserved', 'block');
}

/** The check. opts.rules: the rules object; opts.links: paths the board found to be links while reading (L14). */
export function checkShare(share: unknown, opts: { rules?: LibraryRules; links?: string[] } = {}): CheckResult {
  try {
    return run(compile(opts.rules || LIBRARY_RULES), share, opts.links || []);
  } catch {
    return { blocked: true, findings: [{ file: '', line: 0, rule: 'check_failed', level: 'block' }] };
  }
}

function run(C: Compiled, input: unknown, links: string[]): CheckResult {
  const found = new Map<string, Finding>();
  const add: Add = (file, line, rule, level) => { found.set(`${file}\n${line}\n${rule}\n${level}`, { file, line, rule, level }); };
  if (!input || typeof input !== 'object') throw new TypeError('no share');
  const share = input as ShareInput;
  const type = share.type as string;
  str(share.name, 'name');
  if (type !== 'skill' && type !== 'prompt') { add('name', 0, 'type_unknown', 'block'); return result(C, found); }
  if (!share.fields || typeof share.fields !== 'object' || Array.isArray(share.fields) || !Array.isArray(share.files)) throw new TypeError('bad share');
  // NFC first, as the plan asks. Today it cannot change a result: any path that is not plain ASCII is refused anyway.
  const files = share.files.map((f) => ({ path: str(f.path, 'path').normalize('NFC'), text: str(f.text, 'text') }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const fields = Object.keys(share.fields).sort().map((k) => ({ key: k, text: str(share.fields[k], 'field') }));

  // 1. Counts and sizes, before any pattern reads the text. A field outside the known names is refused here and never
  // read, and is never named (its name could be anything, a secret included). A path over the length limit stops here too.
  const known = C.fields[type];
  for (const f of fields) if (!known.includes(f.key)) add('field:?', 0, 'field_unknown', 'block');
  if (files.length > C.L.files) add('', 0, 'too_many_files', 'block');
  if (files.reduce((n, f) => n + bytes(f.text), 0) > C.L.bytes) add('', 0, 'too_large', 'block');
  for (const f of fields) if (known.includes(f.key) && bytes(f.text) > C.L.fieldBytes) add(`field:${f.key}`, 0, 'too_large', 'block');
  files.forEach((f, i) => { if (f.path.length > C.L.pathChars) add(`file ${i + 1}`, 0, 'path_invalid', 'block'); });
  if ([...share.name].length > 4 * C.L.nameChars) add('name', 0, 'too_large', 'block');
  if (found.size) return result(C, found);

  // 2. Paths, names and structure.
  const paths = files.map((f) => f.path);
  const labels = files.map((f, i) => {
    const problem = pathProblem(C, f.path, i, paths);
    const label = problem || secretIn(C, f.path) ? `file ${i + 1}` : f.path; // a bad path is never echoed
    if (problem) add(label, 0, problem, 'block');
    scan(C, f.path, label, 'path', (file, _line, rule, level) => add(file, 0, rule, level)); // a path has no lines
    if (links.includes(f.path)) add(label, 0, 'link', 'block');
    return label;
  });
  nameRules(C, share, add);
  scan(C, share.name, 'name', 'field', add);
  for (const f of fields) scan(C, f.text, `field:${f.key}`, 'field', add); // every field is a known name by now
  if (type === 'skill') {
    const top = files.findIndex((f) => f.path === 'SKILL.md');
    if (top === -1) add('SKILL.md', 0, 'one_skill_file', 'block');
    else settings(C, files[top].text, share.name, add);
  } else {
    if (files.length !== 1 || files[0].path !== 'prompt.md') add('prompt.md', 0, 'prompt_one_file', 'block');
    const p = files.find((f) => f.path === 'prompt.md');
    if (p) promptRules(p.text, add);
  }

  // 3. Text: every file, with the patterns for its type.
  files.forEach((f, i) => {
    if (f.text.startsWith('#!')) add(labels[i], 1, 'file_type', 'block');
    scan(C, f.text, labels[i], type, add);
  });
  return result(C, found);
}

/** A shared prompt (P1, P4): one file with text, no settings block, and no special first character. */
function promptRules(text: string, add: Add): void {
  const body = text.replace(/^\s+/, '');
  if (!body) return add('prompt.md', 1, 'prompt_empty', 'block');
  if (text.split('\n')[0] === '---') add('prompt.md', 1, 'settings_not_allowed', 'block');
  if ('/!#'.includes(body[0])) add('prompt.md', text.slice(0, text.length - body.length).split('\n').length, 'prompt_start', 'block');
}

function secretIn(C: Compiled, s: string): boolean {
  return C.patterns.some((p) => p.in.includes('path') && p.code.startsWith('secret_') && new RegExp(p.re.source, p.re.flags.replace('g', '')).test(s));
}

/** Sorted, de-duplicated, at most limits.findings long. Blocked is decided before anything is cut. */
function result(C: Compiled, found: Map<string, Finding>): CheckResult {
  const all = [...found.values()].sort((a, b) => cmp(a.file, b.file) || a.line - b.line || cmp(a.rule, b.rule) || cmp(a.level, b.level));
  const blocked = all.some((f) => f.level === 'block');
  const findings = all.slice(0, C.L.findings);
  if (all.length > C.L.findings) findings.push({ file: '', line: 0, rule: 'findings_cut', level: 'warn' });
  return { blocked, findings };
}
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
