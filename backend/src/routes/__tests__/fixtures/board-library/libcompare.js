'use strict';
// Compare, in the "name taken" panel of Add to mine (LB4.1, CC-20261201-hn2n): what is on this computer under that name
// against the version from Global, file by file, as changed lines. Read only: it never writes, follows a link or runs
// anything. Text only, shown as plain text on the page.
//   Limits: 200 files and 256 KB a file are read; 400 changed lines in all are shown, then "more changes not shown".
//   Failure: a file that cannot be read is listed with why; the comparison still shows the rest.
//   compareUpdate (LB4.2): the comparison before Update. Every file in either version (and, three ways, in the version the
//     person added) is listed with what happened to it; the changed lines are shown up to libdiff's line limit, and above
//     it both full versions are shown instead. Nothing is cut: no total line budget, unlike Compare above.
const fs = require('fs');
const path = require('path');
const { diffLines, changedLines } = require('./libdiff');

const MAX_FILES = 200, MAX_BYTES = 256 * 1024, MAX_LINES = 400, CUT = '(more files)';

/** The files of a local folder: { path: text | { problem } }, without following links. */
function localFiles(dir, io = fs) {
  const out = {};
  let n = 0;
  function walk(abs, rel) {
    for (const name of io.readdirSync(abs).sort()) {
      if (++n > MAX_FILES) { out[CUT] = { problem: `more than ${MAX_FILES} files, so the rest are not compared`, cut: true }; return; }
      const p = path.join(abs, name), r = rel ? rel + '/' + name : name, st = io.lstatSync(p);
      if (st.isSymbolicLink()) { out[r] = { problem: 'a link, not opened' }; continue; }
      if (st.isDirectory()) { walk(p, r); continue; }
      out[r] = st.size > MAX_BYTES ? { problem: 'too large to compare' } : io.readFileSync(p, 'utf8');
    }
  }
  try { walk(dir, ''); } catch (e) { out['(folder)'] = { problem: 'could not be read (' + String(e.code || 'error').slice(0, 20) + ')', cut: true }; }
  return out;
}

// ---- LB4.2: the comparison Update shows ----

const tick = () => new Promise((r) => setImmediate(r));
/** How one side differs from where it started: 'the same', 'added', 'removed' or 'changed'. */
const how = (was, now) => (was === now ? 'the same' : was === undefined ? 'added' : now === undefined ? 'removed' : 'changed');
const TWO = { added: 'new in this version', removed: 'removed in this version', changed: 'changed', 'the same': 'the same' };

/** One file, yours against the new version: its changed lines, or both full texts above the line limit. */
function twoWay(f, mine, theirs) {
  const status = TWO[how(mine, theirs)];
  if (status === 'the same') return { path: f, status, lines: [] };
  const lines = changedLines(mine || '', theirs || '');
  return lines ? { path: f, status, lines } : { path: f, status, full: { mine: mine ?? '', theirs: theirs ?? '' } };
}

/** One file, three ways: what you changed and what the new version changed, each against the version you added. */
function threeWay(f, base, mine, theirs) {
  const you = how(base, mine), them = how(base, theirs), out = { path: f, you, them, both: you !== 'the same' && them !== 'the same' && mine !== theirs };
  const yours = you === 'the same' ? [] : changedLines(base || '', mine || ''), news = them === 'the same' ? [] : changedLines(base || '', theirs || '');
  return yours && news ? { ...out, yours, news } : { ...out, full: { mine: mine ?? '', theirs: theirs ?? '' } };
}

/**
 * What Update would change, for the page (plain text only). local: { kind: 'exact'|'edited'|'own', files: { path: text |
 * { problem, cut } } }. theirs: { path: text } (the new version). base: { path: text } (the version the person added) or
 * null when it is not on this computer. Three ways only for a changed copy with its base. complete: false when the
 * person's files could not all be listed, so Update stays off. Yields between files, so a big item never blocks the board.
 */
async function compareUpdate({ local, theirs, base = null }) {
  const three = local.kind !== 'exact' && !!base, files = [];
  let complete = true;
  const all = [...new Set([...Object.keys(local.files), ...Object.keys(theirs), ...(three ? Object.keys(base) : [])])].sort();
  for (const f of all) {
    const mine = local.files[f];
    if (mine && typeof mine === 'object') { files.push({ path: f, status: mine.problem, problem: true }); if (mine.cut) complete = false; continue; }
    files.push(three ? threeWay(f, base[f], mine, theirs[f]) : twoWay(f, mine, theirs[f]));
    await tick();
  }
  return { threeWay: three, baseMissing: local.kind !== 'exact' && !base, complete, files };
}

/** p: the pending add ({ dl, taken }). Returns [{ path, status, lines: [{ op, text }] }] and a `more` flag. */
function compare(p, { prompts, io = fs } = {}) {
  const env = JSON.parse(p.dl.envelope);
  let mine;
  if (p.dl.type === 'prompt') {
    const own = prompts && prompts.list().prompts.find((x) => x.id === p.taken.ownId);
    mine = { 'prompt.md': own ? own.text : { problem: 'it is another prompt from Global' } };
  } else mine = localFiles(p.taken.path, io);
  const theirs = Object.fromEntries(env.files.map((f) => [f.path, f.text]));
  const files = [], all = [...new Set([...Object.keys(mine), ...Object.keys(theirs)])].sort();
  let budget = MAX_LINES, more = false;
  for (const f of all) {
    const a = mine[f], b = theirs[f];
    if (a && typeof a === 'object') { files.push({ path: f, status: a.problem, lines: [] }); continue; }
    const status = a === undefined ? 'only in Global' : b === undefined ? 'only on this computer' : a === b ? 'the same' : 'changed';
    const lines = status === 'the same' ? [] : diffLines(a || '', b || '').filter((d) => d.op !== 'same').map((d) => ({ op: d.op, text: d.line.replace(/\n$/, '') }));
    if (lines.length > budget) more = true;
    files.push({ path: f, status, lines: lines.slice(0, Math.max(0, budget)) });
    budget -= Math.min(budget, lines.length);
  }
  return { files, more };
}

module.exports = { compare, compareUpdate, localFiles, MAX_LINES, MAX_FILES };
