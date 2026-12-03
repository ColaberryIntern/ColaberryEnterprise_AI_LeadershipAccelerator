'use strict';
// Safe file access for the Library (LB1.1, CC-20261201-hn2n): which folders it may read, and how it reads them.
// Read only. No VS Code here. The rules are C19, C20 and D13 in the Library's execution contract.
//
// The main idea: a chain
//   A chain is a list of folders, from the top one the Library checks down to the one being used. Each has its exact real
//   path and its identity (device and inode), saved when it was first checked. It starts at real project folders, or at
//   the folder that contains the Claude folder. Below those, each path is the one above plus one name, so a later look
//   at the disk can never move a chain somewhere else.
// Rules
//   - held() checks the whole chain: every folder must still be the same one, at the same real path, with no links.
//     It runs before and after every listing and every read. If it fails, the result is thrown away and reported.
//   - A symbolic link, a junction, or a file with more than one hard link is never followed or read; it is reported.
//   - A file is read only at its own real path, and the opened file must be the one that was checked.
//   - Work is limited: entries looked at, files, total size, depth, and bytes read. Reaching a limit stops the work and
//     makes the result incomplete, which is never reported as "nothing found".
// Known limit: these checks do not always protect names, sizes or text. Node cannot list a folder, or open a file in
//   it, through an open folder handle, so checking and using a folder are separate steps. Someone who can already change
//   this person's files could swap in another folder, or a link to one, and swap it back between two checks. One swap
//   could show names, sizes and types from the other place. Two or more, at the right moments, could also show text:
//   one while a file is checked, and one while it is opened. A swap that stays in place is caught by the next check.
// Failure: each function returns a reason instead of throwing when one item is bad. No retry: the page has Refresh.
const fs = require('fs');
const path = require('path');

const fsp = fs.promises;
// Listing limits for one item. They are high because real skills include images (one real skill with pictures is 5.7 MB)
// and listing never opens those files. What Read opens is limited in libread.js (200 files, 2 MB). Correction C19.
const LIMITS = { items: 500, entries: 5000, files: 1000, bytes: 50 * 1024 * 1024, depth: 8 };
const CHANGED = 'changed while reading';
const WIN = process.platform === 'win32';
// On Mac and Linux, never follow a link put there at the last moment, and never wait on a pipe. Windows has neither flag.
const OPEN = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0);
/** Test hook: called with a stage name and a path, so a test can change the disk at an exact moment. */
const hooks = { at: async () => {} };

const same = (a, b) => (WIN ? a.toLowerCase() === b.toLowerCase() : a === b);
const idOf = (st) => `${st.dev}:${st.ino}`;
const stat = (p) => fsp.lstat(p, { bigint: true });
/** One plain name: never a path, a parent, or (on Windows) a drive or a hidden stream such as "a.md:b". */
const plain = (n) => typeof n === 'string' && n !== '' && n !== '.' && n !== '..' && !/[/\0]/.test(n) && !(WIN && /[\\:]/.test(n));
const last = (chain) => chain[chain.length - 1];

/** True when every folder in the chain is still the same real folder, at its own path, with no link anywhere. */
async function held(chain) {
  try {
    if (!same(await fsp.realpath(last(chain).path), last(chain).path)) return false;
    for (const f of chain) {
      const st = await stat(f.path);
      if (!st.isDirectory() || st.isSymbolicLink() || idOf(st) !== f.id) return false;
    }
    return true;
  } catch { return false; } // gone or unreadable counts as changed: the caller reports it and uses nothing
}

/** Adds folders to a chain, one name at a time: { chain }, { missing } or { problem }. No folder may be a link. */
async function descend(chain, names) {
  const out = [...chain];
  for (const name of names) {
    if (!plain(name)) return { problem: 'outside' };
    const p = path.join(last(out).path, name);
    await hooks.at('open', p);
    let st;
    try { st = await stat(p); } catch (e) {
      if (!(await held(out))) return { problem: CHANGED };
      return e.code === 'ENOENT' ? { missing: true } : { problem: e.code || 'unreadable' };
    }
    if (st.isSymbolicLink()) return { problem: 'link' };
    if (!st.isDirectory()) return { problem: 'not a folder' };
    out.push({ path: p, id: idOf(st) });
    await hooks.at('opened', p);
  }
  return (await held(out)) ? { chain: out } : { problem: CHANGED };
}

/**
 * The project folders, nearest first: the workspace's real folder, then each real parent, up to the first one that has
 * .git. { levels: [{ path, id }], problem }. With no .git anywhere, only the workspace. Only a confirmed missing .git
 * (ENOENT) lets the search go up. After any other error, only the workspace is used, and the problem is reported.
 */
async function projectLevels(workspace) {
  if (!workspace) return { levels: [], problem: '' }; // no folder is open
  if (typeof workspace !== 'string' || !path.isAbsolute(workspace)) return { levels: [], problem: 'no workspace' };
  const levels = [];
  // Every folder the search looked at is checked again, even when only the workspace is used.
  const done = async (n, problem = '') => ((await held([...levels].reverse())) ? { levels: levels.slice(0, n), problem } : { levels: [], problem: CHANGED });
  let dir;
  try { dir = await fsp.realpath(workspace); } catch { return { levels: [], problem: 'no workspace' }; }
  for (;;) {
    let st;
    try { st = await stat(dir); } catch { return levels.length ? done(1, 'repository unknown') : { levels: [], problem: 'no workspace' }; }
    if (st.isSymbolicLink() || !st.isDirectory()) return { levels: [], problem: levels.length ? CHANGED : 'no workspace' };
    levels.push({ path: dir, id: idOf(st) });
    let git = true;
    try { await stat(path.join(dir, '.git')); } catch (e) {
      if (e.code !== 'ENOENT') return done(1, 'repository unknown');
      git = false;
    }
    await hooks.at('level', dir);
    if (git) return done(levels.length);
    const up = path.dirname(dir);
    if (up === dir) return done(1);
    dir = up;
  }
}

/**
 * Every folder the Library may read: { list: [{ source: 'folder' | 'everywhere', kind: 'skills' | 'commands', above,
 * names }], problems: [{ source, kind, problem }] }. descend(above, names) opens one. Project commands come only from
 * the workspace (C20). A project .claude that is the Claude folder itself is listed only as "everywhere".
 */
async function roots(workspace, claudeDir) {
  const list = [], problems = [], everywhere = [];
  let homeId = '';
  if (typeof claudeDir === 'string' && path.isAbsolute(claudeDir)) {
    const full = path.resolve(claudeDir), name = path.basename(full);
    let parent = '';
    try {
      parent = await fsp.realpath(path.dirname(full));
      const st = await stat(parent);
      const above = [{ path: parent, id: idOf(st) }];
      const own = await stat(path.join(parent, name)).catch(() => null);
      homeId = own ? idOf(own) : '';
      for (const kind of ['skills', 'commands']) everywhere.push({ source: 'everywhere', kind, above, names: [name, kind] });
    } catch (e) {
      // Never there is fine. There and then gone is a change.
      if (parent || e.code !== 'ENOENT') problems.push({ source: 'everywhere', kind: 'all', problem: parent ? CHANGED : e.code || 'unreadable' });
    }
  } else problems.push({ source: 'everywhere', kind: 'all', problem: 'no Claude folder' });
  const { levels, problem } = await projectLevels(workspace);
  if (problem) problems.push({ source: 'folder', kind: 'all', problem });
  for (const [i, level] of levels.entries()) {
    const above = levels.slice(i).reverse(); // from the top of the repository down to this folder
    const own = await stat(path.join(level.path, '.claude')).catch(() => null); // descend() reports any error
    // Skipped only if this is still the same project folder. Otherwise it stays in the list, and descend() reports it.
    if (own && homeId && idOf(own) === homeId && (await held(above))) continue;
    for (const kind of i === 0 ? ['skills', 'commands'] : ['skills']) list.push({ source: 'folder', kind, above, names: ['.claude', kind] });
  }
  return { list: [...list, ...everywhere], problems };
}

/**
 * The only way a folder is listed: { entries: [{ name, st }], more } or { problem }. It lists the last folder in the
 * chain, and looks at no more than max entries.
 */
async function listFolder(chain, max) {
  const dir = last(chain).path, changed = { problem: CHANGED };
  await hooks.at('before-list', dir);
  if (!(await held(chain))) return changed;
  await hooks.at('listing', dir);
  const names = [];
  let more = false;
  try {
    for await (const d of await fsp.opendir(dir)) {
      if (names.length >= max) { more = true; break; } // leaving the loop closes the folder
      names.push(d.name);
    }
  } catch (e) { return (await held(chain)) ? { problem: e.code || 'unreadable' } : changed; }
  await hooks.at('after-list', dir);
  if (!(await held(chain))) return changed; // so nothing is asked about an entry after a swap
  const entries = [];
  let problem = '';
  for (const name of names.sort()) {
    try { entries.push({ name, st: await stat(path.join(dir, name)) }); } catch (e) { problem = e.code || 'unreadable'; }
  }
  await hooks.at('after-stat', dir);
  if (!(await held(chain))) return changed;
  return { entries, more, ...(problem ? { entryProblem: problem } : {}) };
}

/**
 * Files below a chain: { files: [{ path, size, name, id, chain }], bytes, problem, complete, changed }. path uses "/" and
 * starts at the last folder in the chain. name, id and chain let readText() open exactly that file. complete is false
 * when anything was not seen. changed means a folder changed while being read: nothing is returned.
 * accept: which files to collect (all by default); the others still count as entries looked at.
 */
async function walk(chain, limits = LIMITS, accept = () => true) {
  const files = [], queue = [{ rel: '', chain, depth: 0 }];
  let bytes = 0, seen = 0, problem = '', complete = true;
  const miss = (p) => { problem = problem || p; complete = false; };
  while (queue.length) {
    const at = queue.shift(), list = await listFolder(at.chain, limits.entries - seen);
    if (list.problem === CHANGED) return { files: [], bytes: 0, problem: CHANGED, complete: false, changed: true };
    if (list.problem) { miss(list.problem); continue; }
    if (list.entryProblem) miss(list.entryProblem);
    seen += list.entries.length;
    for (const { name, st } of list.entries) {
      const rel = at.rel ? at.rel + '/' + name : name;
      if (st.isSymbolicLink() || (st.isFile() && st.nlink > 1n)) { miss('link'); problem = 'link'; continue; }
      if (st.isDirectory()) {
        if (at.depth + 1 >= limits.depth) miss('too deep');
        else queue.push({ rel, chain: [...at.chain, { path: path.join(last(at.chain).path, name), id: idOf(st) }], depth: at.depth + 1 });
        continue;
      }
      if (!st.isFile()) { miss('not a normal file'); continue; }
      if (!accept(rel)) continue;
      if (files.length >= limits.files) { miss('too many files'); return done(); }
      if (bytes + Number(st.size) > limits.bytes) { miss('too large'); return done(); }
      files.push({ path: rel, size: Number(st.size), name, id: idOf(st), chain: at.chain });
      bytes += Number(st.size);
    }
    if (list.more || seen >= limits.entries) { if (list.more || queue.length) miss('too many entries'); break; }
  }
  return done();
  function done() { return { files: files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)), bytes, problem, complete, changed: false }; }
}

/** Checks one file in the last folder of a chain: { path, id, size } or { problem }. want: the id it must have, if known. */
async function checkFile(chain, name, want = '') {
  if (!plain(name)) return { problem: 'outside' };
  if (!(await held(chain))) return { problem: CHANGED };
  const file = path.join(last(chain).path, name);
  await hooks.at('check-file', file);
  try {
    const st = await stat(file);
    if (st.isSymbolicLink() || (st.isFile() && st.nlink > 1n)) return { problem: 'link' };
    if (!st.isFile()) return { problem: 'not a normal file' };
    // BACKUP of held(chain) above and below (every folder is the checked one, with no link) and of the lstat link check
    // on the file itself: the real path must be this exact path, as a link in any folder above would give a different one.
    if (!same(await fsp.realpath(file), file)) return { problem: 'link' };
    // Its size and id are used only if every folder above is still the checked one.
    if (!(await held(chain)) || (want && idOf(st) !== want)) return { problem: CHANGED };
    return { path: file, id: idOf(st), size: Number(st.size) };
  } catch (e) { return { problem: (await held(chain)) ? e.code || 'unreadable' : CHANGED }; }
}

/**
 * Up to max bytes of one file, as { text, more, read } or { problem, read }. read is always the number of bytes that
 * were really read from the disk, even when the text is refused or the read fails partway.
 */
async function readText(chain, name, max, want = '') {
  let h, read = 0;
  const no = (problem) => ({ problem, read });
  try {
    const file = await checkFile(chain, name, want);
    if (file.problem) return no(file.problem);
    await hooks.at('before-open', file.path);
    h = await fsp.open(file.path, OPEN);
    const now = await h.stat({ bigint: true });
    // Same file as the one checked above? A link put there in between points somewhere else.
    if (idOf(now) !== file.id) return no(CHANGED);
    // A hard link made after the check means another place now shares this file.
    if (now.nlink > 1n) return no(CHANGED);
    const buf = Buffer.alloc(Math.min(max, Number(now.size)));
    while (read < buf.length) {
      const { bytesRead } = await h.read(buf, read, buf.length - read, read);
      if (!bytesRead) break;
      read += bytesRead;
    }
    await hooks.at('after-read', file.path);
    if (!(await held(chain))) return no(CHANGED);
    const data = buf.subarray(0, read), more = Number(now.size) > read;
    if (data.includes(0)) return no('not text');
    // A cut can land inside a character. With stream: true, that unfinished character is left out, and anything else
    // that is not valid UTF-8 is still refused. A byte-order mark is kept, because it changes how settings are read.
    try { return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data, { stream: more }), more, read }; } catch { return no('not text'); }
  } catch (e) {
    return no((await held(chain)) ? e.code || 'unreadable' : CHANGED);
  } finally { if (h) await h.close().catch((e) => console.error('[tab-board] library file did not close', e.code)); }
}

/** Runs fn over list, at most n at a time, keeping the order. */
async function mapLimit(list, n, fn) {
  const out = new Array(list.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => {
    while (next < list.length) { const i = next++; out[i] = await fn(list[i], i); }
  }));
  return out;
}

module.exports = { LIMITS, CHANGED, hooks, roots, projectLevels, descend, held, listFolder, walk, checkFile, readText, mapLimit, plain, idOf, stat };
