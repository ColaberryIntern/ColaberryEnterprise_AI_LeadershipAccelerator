'use strict';
// The Library safety check (LB2.2, CC-20261201-hn2n): spec section 5, load-time-risks.md L1 to L20 and P1 to P5, C9.
// Pure: no files, no network, no VS Code. The rules are data in librules.json, byte-identical to the server's
// libraryRules.json, and backend/src/services/library/libraryCheck.ts is this file's line-for-line twin: both must give
// the same result for every example in libraryCheckExamples.json (libchecktest.js). The board runs it so a blocked
// share is never sent; the server runs its twin again and its answer is the one that counts.
//
// A share is { type: 'skill' | 'prompt', name, fields: { name: text }, files: [{ path, text }] } (the C9 envelope).
// The result is { blocked, findings: [{ file, line, rule, level }] }. A finding names a file (or `field:<name>`, or
// `name`), a line and a rule code, and NEVER the matched text, so a secret cannot leak through a result or a log.
// Order: counts and sizes first; if any is over, stop before any pattern reads the text. Then paths, structure, the
// skill settings block, and the text patterns. Any error at all becomes a refusal (`check_failed`), never a pass.
// Unicode: \p{Cn} (unassigned) follows the running Node's Unicode tables, so a character assigned in a newer Unicode
// version can be refused on one side and allowed on the other. The server's answer decides.
// Passing means "nothing known was found". It never means the item is safe; an approver reads every file.

const RULES = require('./librules.json');
const LEVELS = ['block', 'warn'];
const CONTEXTS = ['skill', 'prompt', 'field', 'path'];
const FAILED = Object.freeze({ blocked: true, findings: [Object.freeze({ file: '', line: 0, rule: 'check_failed', level: 'block' })] });

/** UTF-8 size of a text, without reading it twice. */
const bytes = (s) => Buffer.byteLength(s, 'utf8');
const str = (v, what) => { if (typeof v !== 'string') throw new TypeError(`${what} is not text`); return v; };

/** Checks the rules themselves and compiles them once. Throws on anything missing or unsafe (fail closed). */
function compile(rules) {
  const r = rules || {};
  const L = r.limits || {};
  for (const k of ['files', 'bytes', 'fieldBytes', 'nameChars', 'pathChars', 'pathParts', 'descriptionChars', 'findings']) {
    if (!Number.isInteger(L[k]) || L[k] < 1) throw new Error(`limit ${k} is missing`);
  }
  const lists = ['extensions', 'skillSettings', 'reservedNames', 'reservedFiles', 'reservedFolders'];
  for (const k of lists) if (!Array.isArray(r[k]) || !r[k].length) throw new Error(`${k} is missing`);
  if (!r.fields || !Array.isArray(r.fields.skill) || !Array.isArray(r.fields.prompt)) throw new Error('fields are missing');
  if (!Array.isArray(r.patterns) || !r.patterns.length) throw new Error('patterns are missing');
  const patterns = r.patterns.map((p) => {
    if (!p || !p.code || !LEVELS.includes(p.level) || !Array.isArray(p.in) || !p.in.every((c) => CONTEXTS.includes(c))) throw new Error(`pattern ${p && p.id} is malformed`);
    const src = str(p.pattern, `pattern ${p.id}`);
    // Fixed limits: no unbounded repeat and no repeated group, so a pattern cannot run away on long text.
    if (/(?<!\\)[+*]|\{\d+,\}|\)\{/.test(src)) throw new Error(`pattern ${p.id} has an unbounded or nested repeat`);
    if (p.flags !== undefined && p.flags !== 'i') throw new Error(`pattern ${p.id} has flags other than i`);
    return { code: p.code, level: p.level, in: p.in, re: new RegExp(src, 'gmu' + (p.flags || '')) };
  });
  return {
    L, patterns,
    fields: { skill: r.fields.skill, prompt: r.fields.prompt },
    extensions: r.extensions.map((e) => e.toLowerCase()),
    skillSettings: r.skillSettings,
    reservedNames: r.reservedNames,
    reservedFiles: r.reservedFiles.map((e) => e.toLowerCase()),
    reservedFolders: r.reservedFolders.map((e) => e.toLowerCase()),
    skillName: new RegExp(str(r.skillName, 'skillName'), 'u'),
    deviceName: new RegExp(str(r.deviceName, 'deviceName'), 'iu'),
    pathPart: new RegExp(str(r.pathPart, 'pathPart'), 'u'),
    hidden: patternByCode(patterns, 'hidden_character'),
  };
}
function patternByCode(patterns, code) {
  const p = patterns.find((x) => x.code === code);
  if (!p) throw new Error(`pattern ${code} is missing`);
  return new RegExp(p.re.source, 'u');
}

/** Line number (1-based) of a character offset, from the sorted offsets where lines start. */
function lineAt(starts, at) {
  let lo = 0, hi = starts.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= at) lo = mid; else hi = mid - 1; }
  return lo + 1;
}
function lineStarts(text) {
  const out = [0];
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) out.push(i + 1);
  return out;
}

/** Every pattern for this context over one text: at most one finding per rule per line. */
function scan(C, text, label, context, add) {
  if (!text) return;
  const starts = lineStarts(text);
  for (const p of C.patterns) {
    if (!p.in.includes(context)) continue;
    p.re.lastIndex = 0;
    let last = -1;
    for (const m of text.matchAll(p.re)) {
      const line = lineAt(starts, m.index);
      if (line !== last) add(label, line, p.code, p.level);
      last = line;
    }
  }
}

/** A path's problem code, or '' when it is a plain relative path the Library may hold. */
function pathProblem(C, p, i, all) {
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
function settings(C, text, name, add) {
  const lines = text.split('\n');
  if (lines[0] !== '---') return add('SKILL.md', 1, 'settings_unreadable', 'block');
  const end = lines.indexOf('---', 1);
  if (end === -1) return add('SKILL.md', 1, 'settings_unreadable', 'block');
  const seen = {};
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
function value(raw) {
  if (raw === '') return null;
  if (raw[0] === '"') { const m = raw.match(/^"([^"\\]*)"$/); return m ? m[1] : null; }
  if (raw[0] === "'") { const m = raw.match(/^'((?:[^']|'')*)'$/); return m ? m[1].replace(/''/g, "'") : null; }
  if (/^[-?:,[\]{}#&*!|>%@`]/.test(raw) || /: | #|:$/.test(raw)) return null;
  return raw;
}

/** The name a person gives a share: for a skill, the folder and settings name (L15, L16). */
function nameRules(C, share, add) {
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
function checkShare(share, opts = {}) {
  try {
    return run(compile(opts.rules || RULES), share, opts.links || []);
  } catch {
    return { blocked: true, findings: FAILED.findings.map((f) => ({ ...f })) };
  }
}

function run(C, share, links) {
  const found = new Map();
  const add = (file, line, rule, level) => { const f = { file, line, rule, level }; found.set(`${file}\n${line}\n${rule}\n${level}`, f); };
  if (!share || typeof share !== 'object') throw new TypeError('no share');
  const type = share.type;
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
function promptRules(text, add) {
  const body = text.replace(/^\s+/, '');
  if (!body) return add('prompt.md', 1, 'prompt_empty', 'block');
  if (text.split('\n')[0] === '---') add('prompt.md', 1, 'settings_not_allowed', 'block');
  if ('/!#'.includes(body[0])) add('prompt.md', text.slice(0, text.length - body.length).split('\n').length, 'prompt_start', 'block');
}

function secretIn(C, s) {
  return C.patterns.some((p) => p.in.includes('path') && p.code.startsWith('secret_') && new RegExp(p.re.source, p.re.flags.replace('g', '')).test(s));
}

/** Sorted, de-duplicated, at most limits.findings long. Blocked is decided before anything is cut. */
function result(C, found) {
  const all = [...found.values()].sort((a, b) => cmp(a.file, b.file) || a.line - b.line || cmp(a.rule, b.rule) || cmp(a.level, b.level));
  const blocked = all.some((f) => f.level === 'block');
  const findings = all.slice(0, C.L.findings);
  if (all.length > C.L.findings) findings.push({ file: '', line: 0, rule: 'findings_cut', level: 'warn' });
  return { blocked, findings };
}
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

module.exports = { checkShare, compile, RULES };
