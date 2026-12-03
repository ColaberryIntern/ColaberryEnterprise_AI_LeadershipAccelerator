'use strict';
// Finishing or undoing a change that a crash interrupted, and noticing a copy the person deleted (LB4.1,
// CC-20261201-hn2n; D11 "a missing copy", D12 rule 5). Every function here runs while the Library lock is held.
//
//   recoverNow()       applies D12 rule 5's table (libinstallstate.decide) to each log: nothing, finished, put back, or
//                      unclear. Unclear changes nothing and is shown to the person. Then clears Tab Board's own staging.
//   reconcile(account) a recorded folder that is confirmed gone (ENOENT, every folder above it a real folder), or that is
//                      now a DIFFERENT folder (another device and inode) whose files are not exactly the Library version
//                      (the person's own work replaced it), is recorded as none, with the next change number. A different
//                      folder with exactly those files (a copied Claude folder) keeps counting. Skipped while any log is
//                      unfinished.
//   Every rename and save here checks lock.own() first (D12 rule 6, g.mustOwn).
//   settle(id)         after the person checked an unclear change: its log is kept, renamed <id>.settled-<time>, so it is
//                      no longer replayed. Nothing in the skills folder changes.
// Failure: a rename or record write that fails throws, and the log stays for the next check.
const path = require('path');
const { decide, applyRecord, recordChange } = require('./libinstallstate');
const { InstallError } = require('./libinstallfs');

function createRecovery({ g, io, records, lock, now }) {
  const { P } = g;
  function recoverNow() {
    const out = { done: [], unclear: [] };
    for (const { id, log, damaged } of records.logs()) {
      if (damaged) { out.unclear.push({ id, where: [] }); continue; }
      const seen = { dest: g.idOf(log.dest), backup: log.backup ? g.idOf(log.backup) : null, staging: log.staging ? g.idOf(log.staging) : null };
      const what = decide(log, seen);
      if (what === 'unclear') { out.unclear.push({ id, where: [log.dest, log.backup, log.staging].filter(Boolean) }); continue; }
      if (what === 'putBack') { g.checkChain(log.backup); g.checkChain(log.dest); g.mustOwn(); io.renameSync(log.backup, log.dest); }
      if (what === 'finished') { const state = records.load(); applyRecord(state, log); g.mustOwn(); records.save(state); }
      if (log.staging && seen.staging && seen.staging === log.newId && what !== 'finished') io.rmSync(log.staging, { recursive: true, force: true });
      records.removeLog(id);
      out.done.push({ id, what });
    }
    clearStaging(out.unclear);
    return out;
  }

  // Under the lock nothing else is staging, so a folder left there by a crash before its log was written is Tab Board's
  // own half-made copy and is removed. Kept: one an unclear log names, and anything that is a link (never followed).
  function clearStaging(unclear) {
    let names;
    try { names = io.readdirSync(P.staging); g.checkChain(path.join(P.staging, 'x')); } catch { return; }
    const keep = new Set(unclear.flatMap((u) => u.where).map((w) => w.toLowerCase()));
    for (const n of names) {
      const p = path.join(P.staging, n);
      try { if (keep.has(p.toLowerCase()) || io.lstatSync(p).isSymbolicLink()) continue; io.rmSync(p, { recursive: true, force: true }); } catch (e) { console.error('[tab-board] staging cleanup failed', e && e.code); }
    }
  }

  async function reconcile(account) {
    return lock.with(async () => {
      const left = recoverNow();
      if (left.unclear.length || records.logs().length) return [];
      const state = records.load(), gone = [];
      let moved = false;
      for (const rec of Object.values(state.items)) {
        if (!rec.folder) continue;
        const here = g.idOf(rec.folder);
        if (here !== null && (here === 'error' || !rec.id || here === rec.id)) continue; // the same folder (edited or not)
        try { g.checkChain(rec.folder); } catch { continue; }
        // Another folder is there now (device and inode, D12 rule 5). With exactly the Library files it is a copy of the
        // same version (a copied or restored Claude folder): it keeps counting, under its new id. Anything else is the
        // person's own work, which replaced the Library copy: none (D11).
        if (here !== null && g.kindOf(rec.folder, rec) === 'exact') { rec.id = here; moved = true; continue; }
        Object.assign(rec, { folder: null, versionId: null, id: null });
        recordChange(rec, { id: records.newId(), number: rec.next || 1, versionId: null, account: account || null });
        gone.push(rec.itemId);
      }
      if (gone.length || moved) { g.mustOwn(); records.save(state); }
      return gone;
    });
  }

  async function settle(id) {
    return lock.with(async () => {
      if (typeof id !== 'string' || !/^[0-9a-f-]{8,64}$/i.test(id)) throw new InstallError('id', 'That is not a change id.');
      const from = path.join(P.logs, id + '.json');
      g.checkChain(from);
      g.mustOwn();
      io.renameSync(from, path.join(P.logs, `${id}.settled-${now()}`));
      return recoverNow();
    });
  }

  return { recoverNow, reconcile, settle, recover: () => lock.with(async () => recoverNow()) };
}

module.exports = { createRecovery };
