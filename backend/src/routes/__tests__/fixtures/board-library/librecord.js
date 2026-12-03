'use strict';
// The local install record, the device id, change numbers, the crash log and the D11 reports (LB4.1, CC-20261201-hn2n;
// execution contract C13, D11, D12 rules 5 and 6).
//
// Files, all in <Claude folder>/tab-board/library/ (C13: never in a skills or commands folder):
//   installs.json   { version: 1, deviceId, items: { <itemId>: record } }. A record holds the item, the local name and
//                   folder, the exact Library version now in place (or null), the approved envelope's sha256, the sha256
//                   of what is on the computer, each file's sha256, the backups, and its ledger: the next change number
//                   and the changes not yet accepted by the server, each with its own random id and the account code it
//                   belongs to. Written to a new file, flushed, then renamed, so it is either the old file or the new one.
//   logs/<id>.json  the D12 rule 5 log, written (new file, flush, rename) before the first rename of an action, and
//                   deleted only after the record and its change number are saved.
// Every write here runs while the caller holds the Library lock (liblock.js); this module never takes it itself, except
// the reporter, which takes it only around the record changes a report needs (renumbering, marking changes accepted).
//
// Account code: sha256 of the lower-case sign-in email, made here, never sent or logged. A change made while nobody was
// signed in has no account and is never sent. A change is sent only while its own account is signed in.
// Failure: a damaged installs.json is kept under a new name and the board says so; it is never silently replaced by an
// empty record while a copy of it is kept. A failed write throws, and the file on disk is unchanged.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_GROUP = 100, MAX_CONFLICTS = 3;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const accountCode = (email) => (email ? crypto.createHash('sha256').update(String(email).trim().toLowerCase()).digest('hex') : null);
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

function places(claudeDir) {
  const lib = path.join(claudeDir, 'tab-board', 'library');
  return { lib, file: path.join(lib, 'installs.json'), logs: path.join(lib, 'logs'), staging: path.join(lib, 'staging'), backups: path.join(lib, 'backups') };
}

/** Writes JSON to a new file in the same folder, flushes it, then renames it over `file`. */
function writeAtomic(file, data, io = fs) {
  io.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.' + crypto.randomBytes(6).toString('hex') + '.tmp';
  const h = io.openSync(tmp, 'wx');
  try { io.writeSync(h, JSON.stringify(data, null, 1)); io.fsyncSync(h); } catch (e) { io.closeSync(h); io.rmSync(tmp, { force: true }); throw e; }
  io.closeSync(h);
  try { io.renameSync(tmp, file); } catch (e) { io.rmSync(tmp, { force: true }); throw e; }
}

// ---- The ledger: change numbers (D11). Pure. ----

/** A new change: the next number for this item on this device, a random id, the version now in place (or null). */
function addChange(ledger, versionId, account, newId = () => crypto.randomUUID()) {
  const c = { id: newId(), number: ledger.next || 1, versionId: versionId || null, account: account || null };
  ledger.next = c.number + 1;
  ledger.changes = [...(ledger.changes || []), c];
  return c;
}
/** The changes this account may send now, oldest first, at most 100. */
const sendable = (ledger, account) => (account ? (ledger.changes || []).filter((c) => c.account === account).slice(0, MAX_GROUP) : []);
/** The server accepted these ids. Saving the same ids again changes nothing. */
function accepted(ledger, ids) { const s = new Set(ids); ledger.changes = (ledger.changes || []).filter((c) => !s.has(c.id)); }
/**
 * 409 InstallConflict: every unsent change of this account gets a number above both `last` (the server's highest) and
 * every number used here, with the same id and in the same order. If the last of them no longer describes what is in
 * place now (`current`), the current state is added as a new change with a new id.
 */
function renumber(ledger, last, account, current, newId = () => crypto.randomUUID()) {
  let n = Math.max(Number(last) || 0, (ledger.next || 1) - 1);
  const mine = (ledger.changes || []).filter((c) => c.account === account);
  for (const c of mine) c.number = ++n;
  ledger.next = n + 1;
  const end = mine[mine.length - 1];
  if (!end || (end.versionId || null) !== (current || null)) addChange(ledger, current, account, newId);
}

// ---- The record file ----

function createRecords({ claudeDir, io = fs, newId = () => crypto.randomUUID(), now = Date.now }) {
  const P = places(claudeDir);
  function load() {
    let raw;
    try { raw = io.readFileSync(P.file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return { version: 1, deviceId: null, items: {} }; throw e; }
    try {
      const j = JSON.parse(raw);
      if (j && j.version === 1 && j.items && typeof j.items === 'object' && !Array.isArray(j.items)) return j;
    } catch { /* damaged: below */ }
    const kept = path.join(P.lib, `installs.damaged-${now()}.json`);
    io.renameSync(P.file, kept);
    throw Object.assign(new Error('The Library install record was damaged. It was kept as ' + path.basename(kept) + '.'), { why: 'damaged', kept });
  }
  const save = (state) => writeAtomic(P.file, state, io);
  /** The random device id (assumption 5), made once under the lock and saved before it is used. */
  function device(state) {
    if (!state.deviceId) { state.deviceId = 'tb-' + crypto.randomBytes(16).toString('hex'); save(state); }
    return state.deviceId;
  }
  const writeLog = (log) => writeAtomic(path.join(P.logs, log.changeId + '.json'), log, io);
  const removeLog = (id) => io.rmSync(path.join(P.logs, id + '.json'), { force: true });
  /** Every log left behind: [{ id, log }] or [{ id, damaged: true }]. */
  function logs() {
    let names = [];
    try { names = io.readdirSync(P.logs).filter((n) => n.endsWith('.json')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    return names.map((n) => { const id = n.slice(0, -5); try { const log = JSON.parse(io.readFileSync(path.join(P.logs, n), 'utf8')); return log && log.changeId === id ? { id, log } : { id, damaged: true }; } catch { return { id, damaged: true }; } });
  }
  return { places: P, load, save, device, writeLog, removeLog, logs, newId };
}

// ---- Reports (D11) ----

/**
 * Sends each item's unsent changes for the signed-in account, in groups of 100, oldest first.
 *   stores: [{ list() -> [[itemId, ledger, current]], update(itemId, fn(ledger, current)) }]. update takes the Library
 *     lock itself and saves. Skills (installs.json, skillStore below) and Global prompts (prompts.json) each give one.
 *   ent: the Enterprise client; account(): the signed-in account code, or null; deviceOf(): the device id, or null.
 * A timeout, 5xx, 429 or being offline leaves the changes for the next check. InstallConflict renumbers under the lock
 * and sends again, up to 3 times in a row; then the item is marked "not recorded on the server" until Try again.
 * A report is accepted before its changes are dropped here, so a lost answer only sends them again, which the server
 * skips (D11): nothing is counted twice.
 */
function createReporter({ stores, ent, account, deviceOf }) {
  const notRecorded = new Set();
  async function sendItem(store, itemId, acct, device) {
    for (let conflicts = 0; ;) {
      const entry = (await store.list()).find(([id]) => id === itemId);
      const group = entry ? sendable(entry[1], acct) : [];
      if (!group.length) return 'sent';
      try {
        await ent.post('/api/board/library/installs/state', { itemId, deviceId: device, changes: group.map((c) => ({ changeId: c.id, number: c.number, versionId: c.versionId })) });
        await store.update(itemId, (ledger) => accepted(ledger, group.map((c) => c.id)));
        conflicts = 0;
      } catch (e) {
        if (!(e && e.serverClass === 'InstallConflict')) return 'later';
        if (++conflicts >= MAX_CONFLICTS) { notRecorded.add(itemId); return 'conflict'; }
        const last = e.detail && Number.isInteger(e.detail.lastChangeNumber) ? e.detail.lastChangeNumber : 0;
        await store.update(itemId, (ledger, current) => renumber(ledger, last, acct, current));
      }
    }
  }
  return {
    notRecorded: (itemId) => notRecorded.has(itemId),
    /** Try again: clears "not recorded" for one item. */
    retry(itemId) { notRecorded.delete(itemId); },
    /** Sends what can be sent now. Never throws for a server problem; returns { itemId: result }. */
    async send() {
      const acct = await account();
      const out = {};
      if (!acct) return out;
      const device = await deviceOf();
      if (!device) return out;
      for (const store of stores) {
        let ids;
        try { ids = (await store.list()).filter(([, l]) => sendable(l, acct).length).map(([id]) => id); } catch (e) { console.error('[tab-board] library record read failed', e && (e.why || e.code)); continue; }
        for (const id of ids) {
          if (!ID.test(id) || notRecorded.has(id)) continue;
          try { out[id] = await sendItem(store, id, acct, device); } catch (e) { out[id] = 'later'; console.error('[tab-board] library report failed', e && (e.errorClass || e.name)); }
        }
      }
      return out;
    },
  };
}

/** The reporter's view of installs.json: each skill record's ledger and the version in place now. */
function skillStore(records, lock) {
  return {
    list: async () => Object.values(records.load().items).map((r) => [r.itemId, r, r.versionId || null]),
    update: (itemId, fn) => lock.with(async () => { const s = records.load(), r = s.items[itemId]; if (r) { fn(r, r.versionId || null); records.save(s); } }),
  };
}

module.exports = { skillStore, places, writeAtomic, addChange, sendable, accepted, renumber, createRecords, createReporter, accountCode, sha, MAX_GROUP, MAX_CONFLICTS };
