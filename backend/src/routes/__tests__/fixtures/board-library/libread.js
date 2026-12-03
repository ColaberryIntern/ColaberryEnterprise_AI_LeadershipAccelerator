'use strict';
// What this computer has: skills and commands, for the Library's Mine page (LB1.1, CC-20261201-hn2n).
// Read only and local. Nothing is sent anywhere, run, or changed. Saved prompts are in libprompts.js.
//
// A skill is a folder with a SKILL.md, which is read before anything else in it. A command is a .md file (a subfolder
// adds "name:"). libpaths.js says which folders are read (C20) and has the safety rules. The text at the top of a file
// (front matter) is read as plain text. It is never parsed as YAML or acted on, and settings files are never read.
const crypto = require('crypto');
const path = require('path');
const { LIMITS, CHANGED, hooks, roots, descend, held, listFolder, walk, checkFile, readText, mapLimit, plain, idOf } = require('./libpaths');
const { frontMatter, settingsName, UNCLEAR } = require('./libmatter');

const HEAD_BYTES = 16 * 1024;
/** What Read opens for one item: files, bytes for each file, and bytes in total. */
const READ = { files: 200, each: 256 * 1024, total: 2 * 1024 * 1024 };
const SCRIPT = /\.(py|js|mjs|cjs|ts|tsx|jsx|sh|bash|zsh|fish|ps1|psm1|bat|cmd|vbs|rb|pl|php|lua|exe|dll|com|msi|jar|wasm|so|dylib|bin)$/i;
// Folders that are never a skill: hidden ones (such as .trash), and the name Claude Code reserves for synced skills.
const NOT_A_SKILL = /^(\..*|synced)$/i;
const PROBLEMS = {
  link: 'It contains a link to another place, so the Library will not open it.', [CHANGED]: 'It changed while it was being read. Press Refresh.',
  'too many files': 'It has more than 1,000 files, so some are not listed.', 'too many entries': 'The Library stopped after 5,000 files and folders, so some may not be listed.',
  'too large': 'It is larger than 50 MB, so some files are not listed.', 'too deep': 'Its folders are nested too deeply, so some are not listed.', 'not text': 'This is not plain text.',
  'no workspace': 'This folder could not be found, so its skills and commands are not listed.',
  'no Claude folder': 'The Claude folder setting is not a full path, so its skills and commands are not listed.',
  gone: 'It could not be found in the folders the Library reads. Press Refresh.', ENOENT: 'It is no longer there. Press Refresh.',
  'repository unknown': 'The board could not check for the top of the repository, so it read only this folder.',
  EACCES: 'This computer did not allow it to be read.', EPERM: 'This computer did not allow it to be read.',
};
const why = (p) => (p ? PROBLEMS[p] || 'It could not be read (' + String(p).slice(0, 40) + ').' : '');

/** One line for a list: no control or direction-changing characters. */
const clean = (s, max) => String(s || '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
/** The first line of writing in a file, for an item with no description. */
function firstLine(text) {
  const body = String(text || '').replace(/^\uFEFF/, '').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '');
  return body.split(/\r?\n/).map((l) => l.replace(/^#+\s*/, '').trim()).find(Boolean) || '';
}
/** An id for one item. It comes from where the item is, never from its name, so two with the same name stay apart. */
const keyOf = (root, rel) => crypto.createHash('sha256').update([root.kind, root.path, rel].join('\0')).digest('hex').slice(0, 32);
const opened = (r, chain) => ({ source: r.source, kind: r.kind, chain, path: chain[chain.length - 1].path });

/**
 * One item. name: what the page shows. fillName: what Use would fill in after "/" (the folder name, or the command's
 * file name with any subfolder first). settingsName: { is: 'none' | 'value' | 'unclear', value } (D13).
 * hasScripts: true, false, or null when not everything could be seen ("no scripts" is never a guess).
 */
const item = (root, rel, over) => ({ key: keyOf(root, rel), type: root.kind === 'skills' ? 'skill' : 'command', source: root.source,
  name: '', fillName: '', settingsName: UNCLEAR, description: '', files: [], bytes: 0, hasScripts: null, problem: '', where: path.join(root.path, ...rel.split('/')), ...over });

/** One skill. entry: { name, st } from a checked listing of its root. Null when it is not a skill. */
async function readSkill(root, entry) {
  if (NOT_A_SKILL.test(entry.name)) return null;
  const shown = clean(entry.name, 120), chain = [...root.chain, { path: path.join(root.path, entry.name), id: idOf(entry.st) }];
  const bad = (p) => item(root, entry.name, { name: shown, fillName: entry.name, problem: why(p) });
  if (entry.st.isSymbolicLink()) return bad('link');
  if (!entry.st.isDirectory()) return null;
  // SKILL.md first, by its own name: however many other files there are, they cannot hide it.
  const head = await readText(chain, 'SKILL.md', HEAD_BYTES);
  if (head.problem === CHANGED) return bad(CHANGED);
  if (head.problem === 'ENOENT') return null;
  const tree = await walk(chain);
  if (tree.changed) return bad(CHANGED);
  const fm = frontMatter(head.text);
  return item(root, entry.name, { name: clean(fm.name, 120) || shown, fillName: entry.name, settingsName: settingsName(head), description: clean(fm.description || firstLine(head.text), 300),
    files: tree.files.map(({ path: p, size }) => ({ path: p, size })), bytes: tree.bytes,
    hasScripts: tree.files.some((f) => SCRIPT.test(f.path)) ? true : tree.complete ? false : null, problem: why(head.problem || tree.problem) });
}

/** One command. f: a file from a checked walk of its root, so its size was checked with every folder above it. */
async function readCommand(root, f) {
  const head = await readText(f.chain, f.name, HEAD_BYTES, f.id), fm = frontMatter(head.text), fillName = f.path.replace(/\.md$/i, '').replace(/\//g, ':');
  const base = { name: clean(fillName, 120), fillName, problem: why(head.problem) };
  if (head.problem === CHANGED || head.problem === 'link') return item(root, f.path, base);
  return item(root, f.path, { ...base, settingsName: settingsName(head), description: clean(fm.description || firstLine(head.text), 300),
    files: [{ path: f.name, size: f.size }], bytes: f.size, hasScripts: false });
}

/** Everything in one root: { found, problem }. */
async function readRoot(root) {
  let found, problem;
  if (root.kind === 'commands') {
    // Only .md files count toward the 500, so other files cannot push a command out of the list.
    const tree = await walk(root.chain, { ...LIMITS, files: LIMITS.items, bytes: Infinity }, (rel) => /\.md$/i.test(rel));
    found = await mapLimit(tree.files, 16, (f) => readCommand(root, f));
    problem = tree.problem === 'too many files' ? 'Only the first 500 commands are listed.' : why(tree.problem);
  } else {
    const list = await listFolder(root.chain, LIMITS.entries);
    if (list.problem) return { found: [], problem: why(list.problem) };
    // Only folders can be skills, so loose files cannot push a skill out of the list.
    const dirs = list.entries.filter((e) => e.st.isDirectory() || e.st.isSymbolicLink());
    found = (await mapLimit(dirs.slice(0, LIMITS.items), 16, (e) => readSkill(root, e))).filter(Boolean);
    problem = [list.more && 'Only the first 5,000 files and folders were looked at.', dirs.length > LIMITS.items && 'Only the first 500 folders were read.', why(list.entryProblem)].filter(Boolean).join(' ');
  }
  await hooks.at('items-read', root.path);
  // If anything above the items was swapped while they were read, nothing from this root is used.
  return (await held(root.chain)) ? { found, problem } : { found: [], problem: why(CHANGED) };
}

/**
 * Everything on this computer: { items, folders, more, complete }. folders lists places that could not be fully read.
 * more is true when there are over 500 items. complete is true only when every folder was listed in full, so a caller
 * knows that no name is missing from it (D13). Sorted by name, then place, so the order never jumps around.
 */
async function readMine(workspace, claudeDir) {
  const all = await roots(workspace, claudeDir), items = [];
  const folders = all.problems.map((p) => ({ ...p, problem: why(p.problem) }));
  let partial = folders.length > 0;
  for (const r of all.list) {
    const at = await descend(r.above, r.names);
    if (at.missing) continue;
    const got = at.problem ? { found: [], problem: why(at.problem) } : await readRoot(opened(r, at.chain));
    items.push(...got.found);
    if (got.problem) { folders.push({ source: r.source, kind: r.kind, problem: got.problem }); partial = true; }
  }
  const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  items.sort((a, b) => order(a.name.toLowerCase(), b.name.toLowerCase()) || order(a.where, b.where));
  const more = items.length > LIMITS.items;
  return { items: items.slice(0, LIMITS.items), folders, more, complete: !partial && !more };
}

/**
 * The files of one item, found again from the allowed folders: { chain, files } or { problem }. Only where and key are
 * used from the caller. Every folder down to the item is checked before any file details are used, and each size
 * comes from a checked listing or checkFile().
 */
async function findFiles(one, workspace, claudeDir) {
  for (const r of (await roots(workspace, claudeDir)).list) {
    // The root's path is known before it is opened, so a root that was replaced is reported instead of skipped.
    const at = path.join(r.above[r.above.length - 1].path, ...r.names), parts = path.relative(at, one.where).split(path.sep);
    if (!parts.every(plain) || keyOf({ kind: r.kind, path: at }, parts.join('/')) !== one.key) continue;
    const open = await descend(r.above, r.names);
    if (!open.chain) return { problem: open.problem || 'ENOENT' };
    if (r.kind === 'commands') {
      const name = parts.pop(), dir = await descend(open.chain, parts);
      if (!/\.md$/i.test(name)) return { problem: 'gone' };
      if (!dir.chain) return { problem: dir.problem || 'ENOENT' };
      const f = await checkFile(dir.chain, name);
      if (f.problem) return { problem: f.problem };
      return { chain: dir.chain, files: [{ path: name, size: f.size, name, id: f.id, chain: dir.chain }] };
    }
    if (parts.length !== 1 || NOT_A_SKILL.test(parts[0])) return { problem: 'gone' }; // a skill is directly inside its root, never deeper
    const dir = await descend(open.chain, parts);
    if (!dir.chain) return { problem: dir.problem || 'ENOENT' };
    const main = await checkFile(dir.chain, 'SKILL.md');
    if (main.problem) return { problem: main.problem };
    const tree = await walk(dir.chain);
    if (tree.changed) return { problem: CHANGED };
    // SKILL.md is always first, even when there are too many other files to list.
    const first = { path: 'SKILL.md', size: main.size, name: 'SKILL.md', id: main.id, chain: dir.chain };
    return { chain: dir.chain, files: [first, ...tree.files.filter((f) => f.id !== main.id)], missed: tree.problem };
  }
  return { problem: 'gone' };
}

/**
 * Every file of one item as plain text, for Read: [{ path, size, text, more } | { path, size, problem }]. SKILL.md is
 * first, and the limits in READ apply, so a huge item cannot use up memory. Every byte read from the disk counts toward
 * the total, including bytes from files that are then refused. If the item changed or is gone, its only row says so,
 * with no size. If some of its files could not be listed, the last row says why.
 */
async function readFiles(one, workspace, claudeDir, limits = READ) {
  if (!one || typeof one.where !== 'string' || typeof one.key !== 'string') return [];
  const now = await findFiles(one, workspace, claudeDir);
  const row = (p) => ({ path: clean(path.basename(one.where), 120), size: 0, problem: why(p) });
  if (now.problem) return [row(now.problem)];
  const out = [];
  let left = limits.total;
  for (const [i, f] of now.files.entries()) {
    if (i >= limits.files || left <= 0) { out.push({ path: f.path, size: f.size, problem: 'Not shown: this item is too large to show in full.' }); continue; }
    const got = await readText(f.chain, f.name, Math.min(limits.each, left), f.id);
    left -= got.read;
    out.push(got.problem ? { path: f.path, size: f.size, problem: why(got.problem) } : { path: f.path, size: f.size, text: got.text.replace(/^\uFEFF/, ''), more: got.more });
  }
  if (now.missed) out.push(row(now.missed)); // some files could not be listed, so a short list never looks complete
  await hooks.at('files-read', one.where);
  return (await held(now.chain)) ? out : [row(CHANGED)];
}

module.exports = { readMine, readFiles, frontMatter, keyOf, SCRIPT, READ };
