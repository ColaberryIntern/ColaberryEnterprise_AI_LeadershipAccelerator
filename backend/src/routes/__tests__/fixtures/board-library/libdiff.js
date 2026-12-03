'use strict';
// What the Library approver must read before Approve turns on (LB3.2, CC-20261201-hn2n; execution contract C9, C11, D4).
//
// D4: reading progress is kept per fixed RANGE OF TEXT, never per visible line, so resizing, zoom and font changes cannot
// mark other text as read. A range is up to 600 characters, cut after a line break when the window has one (otherwise at
// 600 characters, never inside a surrogate pair). The ranges depend only on the text, so the same share always gives the
// same ranges, and a redraw keeps progress. Progress is filed under `progressKey`, which changes with the share's sha256 and
// the live version it is compared with, so new content always starts from nothing (C11).
//
//   new item   every part of the envelope (C9): the name, every form field and every file, each cut into ranges
//   update     the name (always: the tracker does not send the live version's name, so it cannot be compared), and only
//              what changed against the live version: every added, removed or changed field, and for
//              each file the changed lines (removed and added), with up to 2 unchanged lines around them for context
//              (context is shown but not required). An unchanged field or file needs nothing; the full version is a link.
//
// changedLines (LB4.2) is the Update comparison's line diff, with its own line limit (below).
// Pure: no I/O, no vscode. Failure modes: a diff too large to compute line by line (over MAX_CELLS) is shown as the whole
// old text removed and the whole new text added, so it can only ever require MORE reading, never less.
const MAX = 600;
const CONTEXT = 2;
const MAX_CELLS = 4e6;
const byCode = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const lf = (s) => String(s == null ? '' : s).replace(/\r\n?/g, '\n');

/** D4: the text cut into ranges of at most `max` characters, after a line break when possible. Joined, they are the text. */
function ranges(text, max = MAX) {
  const t = String(text == null ? '' : text), out = [];
  let i = 0;
  while (t.length - i > max) {
    let cut = t.lastIndexOf('\n', i + max - 1) + 1;
    if (cut <= i) {
      cut = i + max;
      const c = t.charCodeAt(cut - 1);
      if (c >= 0xd800 && c <= 0xdbff) cut--; // never split a surrogate pair
    }
    out.push(t.slice(i, cut));
    i = cut;
  }
  out.push(t.slice(i));
  return out;
}

/** Lines with their line breaks kept, so joining them gives the text back. */
const lines = (t) => (t ? t.match(/[^\n]*\n|[^\n]+$/g) : []);

/** The line diff of a -> b: [{ op: 'same'|'del'|'add', line }]. Common start and end first; LCS on the rest when small. */
function diffLines(a, b) {
  const A = lines(lf(a)), B = lines(lf(b));
  let s = 0;
  while (s < A.length && s < B.length && A[s] === B[s]) s++;
  let e = 0;
  while (e < A.length - s && e < B.length - s && A[A.length - 1 - e] === B[B.length - 1 - e]) e++;
  const a2 = A.slice(s, A.length - e), b2 = B.slice(s, B.length - e), mid = [];
  if (a2.length * b2.length > MAX_CELLS) {
    for (const line of a2) mid.push({ op: 'del', line });
    for (const line of b2) mid.push({ op: 'add', line });
  } else {
    const n = a2.length, m = b2.length, L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a2[i] === b2[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    let i = 0, j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && a2[i] === b2[j]) { mid.push({ op: 'same', line: a2[i] }); i++; j++; }
      else if (i < n && (j >= m || L[i + 1][j] >= L[i][j + 1])) mid.push({ op: 'del', line: a2[i++] }); // removed lines first
      else mid.push({ op: 'add', line: b2[j++] });
    }
  }
  return [...A.slice(0, s).map((line) => ({ op: 'same', line })), ...mid, ...A.slice(A.length - e).map((line) => ({ op: 'same', line }))];
}

/** The parts of one changed text: context (not required), then each run of removed or added lines cut into ranges. */
function changedParts(prefix, before, after) {
  const ops = diffLines(before, after), parts = [];
  const changed = ops.map((o) => o.op !== 'same');
  let n = 0;
  for (let k = 0; k < ops.length;) {
    if (!changed[k]) {
      const near = changed.slice(Math.max(0, k - CONTEXT), k).some(Boolean) || changed.slice(k + 1, k + 1 + CONTEXT).some(Boolean);
      if (near) parts.push({ op: 'ctx', text: ops[k].line });
      else if (!parts.length || parts[parts.length - 1].op !== 'gap') parts.push({ op: 'gap', text: '' });
      k++;
      continue;
    }
    const op = ops[k].op;
    let text = '';
    while (k < ops.length && ops[k].op === op) text += ops[k++].line;
    for (const r of ranges(text)) parts.push({ id: `${prefix}:${n++}`, op, text: r });
  }
  if (parts.length && parts[0].op === 'gap') parts.shift();
  if (parts.length && parts[parts.length - 1].op === 'gap') parts.pop();
  return parts;
}

const whole = (prefix, text, op) => ranges(lf(text)).map((r, n) => ({ id: `${prefix}:${n}`, op, text: r }));

/** One unit (the name, a field or a file) for a new item, or against its live counterpart for an update. */
function unit(key, kind, label, now, was, update) {
  if (!update) return { key, kind, label, change: 'new', parts: whole(key, now, 'text') };
  if (was === undefined) return { key, kind, label, change: 'added', parts: whole(key, now, 'add') };
  if (now === undefined) return { key, kind, label, change: 'removed', parts: whole(key, was, 'del') };
  if (lf(was) === lf(now)) return { key, kind, label, change: 'same', parts: [] };
  return { key, kind, label, change: 'changed', parts: changedParts(key, was, now) };
}

/**
 * What the approver must read in one share (the tracker's answer, LibraryTrackOut). required: every range id, in page
 * order. progressKey: the content this progress belongs to.
 */
function plan(track, labels = {}) {
  const live = track.live || null, update = !!live;
  const units = [unit('name', 'name', 'Name', track.name, undefined, false)];
  const fNow = track.fields || {}, fWas = (live && live.fields) || {};
  for (const k of [...new Set([...Object.keys(fNow), ...(update ? Object.keys(fWas) : [])])].sort(byCode)) {
    units.push(unit('field:' + k, 'field', labels[k] || k, fNow[k], update ? fWas[k] : undefined, update));
  }
  const pNow = new Map((track.files || []).map((f) => [f.path, f.text])), pWas = new Map(((live && live.files) || []).map((f) => [f.path, f.text]));
  for (const p of [...new Set([...pNow.keys(), ...(update ? pWas.keys() : [])])].sort(byCode)) {
    units.push(unit('file:' + p, 'file', p, pNow.get(p), update ? pWas.get(p) : undefined, update));
  }
  const required = units.flatMap((u) => u.parts.filter((p) => p.id).map((p) => p.id));
  return { update, units, required, progressKey: progressKey(track) };
}

/** Progress belongs to this exact content: the share's hash, and for an update the live version it is compared with. */
const progressKey = (track) => [track.id, track.sha256, track.expectedLiveVersionId || '-', (track.live && track.live.sha256) || '-'].join('|');

// LB4.2: the line limit for the Update comparison on the person's computer. Two texts with more lines than this together
// are not compared line by line; the caller shows both in full instead. It also bounds the work: at most
// (LINE_LIMIT / 2)^2 = 1,000,000 cells, a few milliseconds, so the board stays responsive.
const LINE_LIMIT = 2000;

/** The removed and added lines of a -> b, without line breaks, or null when the two are over the line limit. */
function changedLines(a, b, limit = LINE_LIMIT) {
  if (lines(lf(a)).length + lines(lf(b)).length > limit) return null;
  return diffLines(a, b).filter((d) => d.op !== 'same').map((d) => ({ op: d.op, text: d.line.replace(/\n$/, '') }));
}

module.exports = { ranges, diffLines, changedLines, plan, progressKey, MAX, LINE_LIMIT };
