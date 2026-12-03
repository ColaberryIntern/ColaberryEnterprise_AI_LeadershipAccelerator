'use strict';
// The rules libinstall.js applies to its record and its log (LB4.1, CC-20261201-hn2n; D3, D11, D12 rules 5 and 8).
// Kept apart so each rule is a small function with its own test. Only treeOf and cleanBackups touch files.
//
//   decide(log, seen)   D12 rule 5's table, from each folder's device and inode now (never its contents):
//     (a) the old folder is in place, or Add's place is empty           -> 'nothing'  (no change number is used)
//     (b) the new folder is in place                                     -> 'finished'
//     (c) Remove: the place is empty and the old folder is in backups    -> 'finished'
//     (d) Update, Replace or Restore: the place is empty and the old folder is in backups -> 'putBack' (no status
//         check, no number). Restore into an empty place (nothing was there) reads like Add: empty is 'nothing'.
//     (e) anything else, including a folder that could not be looked at  -> 'unclear'  (nothing changes; the person decides)
//   LB4.2 added Update (a newer or offered version in place of the current copy) and Restore (a backup put back). Each
//   backup now also keeps where it was (place), its version number and approved sha256, so Restore can put it back
//   exactly and record the version it holds (D3, D11).
//   treeOf(io, dir)     every file under a folder with its sha256, without following links; a link, or more than
//                       1,000 files or 50 MB, gives ok: false (so the folder counts as the person's own work)
//   applyRecord(state, log)   the record and change number after a finished action; saving the same change id twice
//                       changes nothing (D12 rule 5)
//   cleanBackups(io, state, itemId)   rule 8: only an UNCHANGED Library copy outside the newest five is removed
const path = require('path');
const { sha } = require('./librecord');

const TREE = { files: 1000, bytes: 50 * 1024 * 1024 }, KEEP = 5, APPLIED = 50;

const SWAPS = ['replace', 'update', 'restore'];

function decide(log, seen) {
  if (!log || !['add', 'remove', ...SWAPS].includes(log.action)) return 'unclear';
  if (Object.values(seen).includes('error')) return 'unclear';
  const { dest, backup } = seen;
  if (log.action === 'add' || (log.action === 'restore' && !log.oldId)) return dest === null ? 'nothing' : dest === log.newId ? 'finished' : 'unclear';
  if (dest !== null && dest === log.oldId) return 'nothing';
  if (SWAPS.includes(log.action)) {
    if (dest !== null && dest === log.newId) return 'finished';
    if (dest === null && backup !== null && backup === log.oldId) return 'putBack';
    return 'unclear';
  }
  return dest === null && backup !== null && backup === log.oldId ? 'finished' : 'unclear';
}

function treeOf(io, dir) {
  const files = {};
  let count = 0, bytes = 0;
  function walk(abs, rel) {
    for (const name of io.readdirSync(abs).sort()) {
      const p = path.join(abs, name), r = rel ? rel + '/' + name : name, st = io.lstatSync(p);
      if (st.isSymbolicLink()) throw new Error('link');
      if (st.isDirectory()) { walk(p, r); continue; }
      if (!st.isFile()) throw new Error('special');
      if (++count > TREE.files || (bytes += st.size) > TREE.bytes) throw new Error('large');
      files[r] = sha(io.readFileSync(p));
    }
  }
  try { walk(dir, ''); } catch (e) { return { ok: false, why: String((e && (e.code || e.message)) || 'error').slice(0, 30) }; }
  return { ok: true, files: Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) };
}

/** One change in a ledger with a fixed id and number (from the log). The same id again changes nothing. */
function recordChange(rec, c) {
  rec.changes = rec.changes || [];
  if (!rec.changes.some((x) => x.id === c.id)) rec.changes.push({ id: c.id, number: c.number, versionId: c.versionId || null, account: c.account || null });
  rec.next = Math.max(rec.next || 1, c.number + 1);
}
const blank = (itemId) => ({ itemId, type: 'skill', name: '', folder: null, versionId: null, approvedSha: null, localSha: null, files: null, next: 1, changes: [], backups: [], applied: [] });
const localSha = (files) => (files ? sha(JSON.stringify(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))) : null);

/** D3: what a backup holds, from the log of the action that moved it there. */
const backupOf = (log, itemId) => ({ path: log.backup, place: log.dest, kind: log.oldKind, itemId: itemId || null, versionId: log.oldVersionId || null,
  versionNumber: Number.isInteger(log.oldVersionNumber) ? log.oldVersionNumber : null, approvedSha: log.oldApprovedSha || null, files: log.oldFiles || null, at: log.at });

function applyRecord(state, log) {
  const rec = state.items[log.itemId] || (state.items[log.itemId] = blank(log.itemId));
  rec.applied = rec.applied || [];
  if (rec.applied.includes(log.changeId)) return;
  if (log.action === 'remove') {
    rec.backups.push(backupOf(log, log.itemId));
    Object.assign(rec, { folder: null, versionId: null, versionNumber: null });
  } else {
    // Restore: the backup it put back is in place now, so it leaves the list (it was moved, never deleted).
    if (log.action === 'restore') rec.backups = rec.backups.filter((b) => b.path !== log.source);
    if (SWAPS.includes(log.action) && log.oldId) {
      rec.backups.push(backupOf(log, log.oldItemId));
      const other = log.oldItemId && log.oldItemId !== log.itemId ? state.items[log.oldItemId] : null;
      if (other && !(other.applied || []).includes(log.changeId)) { // another item's copy was replaced: it is none now (D11)
        Object.assign(other, { folder: null, versionId: null });
        recordChange(other, { id: log.changeId, number: other.next || 1, versionId: null, account: log.account });
        other.applied = [...(other.applied || []).slice(-APPLIED), log.changeId];
      }
    }
    // id: the folder's device and inode (D12 rule 5), so reconcile can tell when another folder took its place (D11).
    // account: the account code that put it here, so the board can say which account to sign in with (D11).
    Object.assign(rec, { name: log.name, folder: log.dest, versionId: log.versionId || null, versionNumber: Number.isInteger(log.versionNumber) ? log.versionNumber : null,
      approvedSha: log.approvedSha || null, files: log.files || null, localSha: localSha(log.files), id: log.newId || null, account: log.account || null });
  }
  recordChange(rec, { id: log.changeId, number: log.number, versionId: log.action === 'remove' ? null : log.versionId, account: log.account });
  rec.applied = [...rec.applied.slice(-APPLIED), log.changeId];
}

/** Rule 8. Returns the paths removed. Never the person's work, an edited copy, or a copy that changed in backups. */
function cleanBackups(io, state, itemId) {
  const rec = state.items[itemId], gone = [];
  if (!rec || !rec.backups) return gone;
  const exact = rec.backups.filter((b) => b.kind === 'exact' && b.files).sort((a, b) => b.at - a.at);
  for (const b of exact.slice(KEEP)) {
    try { if (io.lstatSync(b.path).isSymbolicLink()) continue; } catch { continue; } // a link put there is never followed or removed
    const t = treeOf(io, b.path);
    if (!t.ok || JSON.stringify(t.files) !== JSON.stringify(Object.fromEntries(Object.entries(b.files).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))))) continue;
    try { io.rmSync(b.path, { recursive: true, force: true }); gone.push(b.path); } catch (e) { console.error('[tab-board] backup cleanup failed', e && e.code); }
  }
  rec.backups = rec.backups.filter((b) => !gone.includes(b.path));
  return gone;
}

module.exports = { decide, treeOf, applyRecord, recordChange, cleanBackups, localSha, KEEP, SWAPS };
