'use strict';
// The pull warning that depends only on what is on this computer (LB4.1 attempt 2, CC-20261201-hn2n; execution contract
// D11 "Pull warnings depend only on what is on the computer", D12 rule 3; T11).
//
//   What counts: every exact Library version that is installed, changed, in a backup or in an unfinished log, for skills
//     (installs.json, logs/) and Global prompts (prompts.json, and prompts.json.bak, D12 rule 7).
//   check(account): at most once a minute (libadd.js tick), the board asks GET /installs/status for those versions, 100
//     at a time, OUTSIDE the lock. Then, under the Library lock, it saves what it learned in
//     <Claude folder>/tab-board/library/pulls.json (new file, flushed, renamed; lock.own() right before the save). A known
//     pull is never forgotten: pulling cannot be undone on the same version.
//   view(): read from that file and the local records, never from the network. So the warning shows offline and after a
//     restart (a fresh load of this module reads the saved file). If the last check failed, it says when the board last
//     checked, in Central time. "unknown" from the server, a different account, or nobody signed in: "cannot be checked".
//   Never: delete, move or replace anything (D12 rule 3: a copy already there stays; Remove is the person's click).
//   LB4.4: each warning on a copy in place names the replacement (a version number) when the server offers one this
//     person may see now, and says plainly when there is none; the box says a pull cannot recall what was copied. The
//     offer itself is libupdate.js's Compare and Update, which download the version again (the server checks access).
//   Logs: only error classes and codes, never an item name, a path's contents, prompt text or an email (safety rule 12).
// Failure: a failed or partial check keeps every known pull and marks the check as failed; nothing else changes. A damaged
// pulls.json reads as empty (the next check learns the pulls again) and is replaced only by a save under the lock.
const fs = require('fs');
const path = require('path');
const { writeAtomic, sha } = require('./librecord');

const GROUP = 100;
const KIND = { installed: 0, edited: 1, backup: 2, unfinished: 3 };
const blankState = () => ({ version: 1, pulled: {}, status: {}, repl: {}, lastOk: null, lastTry: null, failed: false });
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** LB4.4: said once in the Pulled box. A pull stops Global from handing the version out; it cannot take anything back. */
const RECALL = 'A pull cannot recall a copy that was already made, or text that was already used or copied somewhere else. Tab Board only warns you here; nothing on this computer is deleted or replaced without your click.';
/** A replacement the server named ({ versionId, versionNumber }), or null for anything the board cannot read. */
const replOf = (r) => (r && typeof r === 'object' && ID.test(String(r.versionId)) && (r.versionNumber === null || Number.isInteger(r.versionNumber))
  ? { versionId: String(r.versionId).toLowerCase(), versionNumber: r.versionNumber } : null);

/** A time in Central, for "when the board last checked" (Ali's rule: times are shown in Central). */
function central(ms) {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(new Date(ms));
}

/** Every Library version on this computer: [{ versionId, itemId, type, name, kind, where, key, account }]. Pure reads. */
function localVersions({ records, prompts, kindOf, io = fs }) {
  const out = [];
  const add = (o) => { if (o.versionId) out.push({ key: null, account: null, ...o, versionId: String(o.versionId).toLowerCase() }); };
  let state = { items: {} };
  try { state = records.load(); } catch (e) { console.error('[tab-board] library pull check could not read the record', e && (e.why || e.code)); }
  for (const r of Object.values(state.items || {})) {
    if (r.folder && r.versionId) add({ versionId: r.versionId, itemId: r.itemId, type: 'skill', name: r.name, where: r.folder, account: r.account || null, kind: kindOf(r.folder, r) === 'exact' ? 'installed' : 'edited' });
    for (const b of r.backups || []) add({ versionId: b.versionId, itemId: b.itemId || r.itemId, type: 'skill', name: r.name, where: b.path, kind: 'backup' });
  }
  let logs = [];
  try { logs = records.logs(); } catch (e) { console.error('[tab-board] library pull check could not read the logs', e && e.code); }
  for (const { log } of logs) if (log) for (const v of [log.versionId, log.oldVersionId]) add({ versionId: v, itemId: log.itemId, type: 'skill', name: log.name, where: log.dest, kind: 'unfinished' });
  const promptEntries = (lib, where) => {
    for (const e of Object.values(lib || {})) {
      if (!e || typeof e !== 'object') continue;
      if (where === 'saved' && !e.removed) add({ versionId: e.versionId, itemId: e.itemId, type: 'prompt', name: e.name, where: 'Saved from Global', key: 'g' + e.itemId, kind: sha(String(e.text)) === e.textSha ? 'installed' : 'edited' });
      if (where !== 'saved') add({ versionId: e.versionId, itemId: e.itemId, type: 'prompt', name: e.name, where, kind: 'backup' }); // every version in .bak counts (D12 rule 7)
      for (const b of Array.isArray(e.backups) ? e.backups : []) add({ versionId: b && b.versionId, itemId: e.itemId, type: 'prompt', name: e.name, where: where === 'saved' ? 'an earlier version in your saved prompts' : where, kind: 'backup' });
    }
  };
  if (prompts) { try { promptEntries(prompts.list().library, 'saved'); } catch (e) { console.error('[tab-board] library pull check could not read saved prompts', e && e.code); } }
  try { promptEntries(JSON.parse(io.readFileSync(path.join(records.places.lib, 'prompts.json.bak'), 'utf8')).library, 'prompts.json.bak'); } catch { /* no .bak, or not readable: nothing in it to warn about */ }
  return out;
}

/** LB4.4: what the person can do next. Only a version number: never content, and only one the server says they may see now. */
function offerText(repl) {
  return repl ? ` ${repl.versionNumber ? 'Version ' + repl.versionNumber : 'Another version'} is in Global now: Compare it, then Update if you want it. Or Remove moves yours to backups.`
    : ' Global has no other version of it for you now. Remove moves it to backups.';
}

function warningText(x, repl) {
  const n = `"${x.name}"`;
  if (x.kind === 'installed') return `${n} came from a version that was pulled from Global. It is still in place: Tab Board deletes nothing without your click.${offerText(repl)}`;
  if (x.kind === 'edited') return `${n} is your changed copy of a version that was pulled from Global. It is still in place, with your changes.${offerText(repl)}`;
  if (x.kind === 'backup') return `A backup of ${n} is a version that was pulled from Global: ${x.where}`;
  return `An unfinished change for ${n} names a version that was pulled from Global: ${x.where}`;
}

/**
 * records: librecord.createRecords. prompts: libprompts (or null). lock: the Library lock (with, own). kindOf: the
 * installer's (exact / edited / own). ask(ids) -> { states: { id: 'pulled' | 'not_pulled' | 'unknown' }, replacements:
 * { pulledId: { versionId, versionNumber } } } (LB4.4), or the bare states map (1.46.1 callers and tests); may throw.
 * me(): the signed-in account code now, or null.
 *   Replacements (LB4.4, D11): the version the server says is live for a pulled one AND that this person may see now.
 *   Unlike a pull, a replacement is NOT kept forever: every answered check replaces it (so losing access, or the item
 *   going back to nothing live, drops the offer). A failed check keeps the last one; Compare downloads it again anyway,
 *   and the server checks access then.
 */
function createPullWarnings({ records, prompts, lock, kindOf, ask, me = () => null, io = fs, now = Date.now }) {
  const file = path.join(records.places.lib, 'pulls.json');
  let cache = null;
  function load() {
    try {
      const j = JSON.parse(io.readFileSync(file, 'utf8'));
      if (j && j.version === 1 && j.pulled && typeof j.pulled === 'object' && j.status && typeof j.status === 'object') {
        return { ...blankState(), ...j, repl: j.repl && typeof j.repl === 'object' ? j.repl : {} };
      }
    } catch (e) { if (e.code !== 'ENOENT') console.error('[tab-board] library pull record unreadable', e.code || e.name); }
    return blankState();
  }

  /** Asks about every local version, then saves what was learned. Returns { asked, pulled, ok }. Never throws for the network. */
  async function check(account) {
    const ids = [...new Set(localVersions({ records, prompts, kindOf, io }).map((x) => x.versionId))];
    if (!ids.length) return { asked: 0, pulled: 0, ok: true };
    const at = now(), answers = {}, repl = {};
    let ok = !!account;
    for (let i = 0; ok && i < ids.length; i += GROUP) {
      try {
        const got = await ask(ids.slice(i, i + GROUP));
        Object.assign(answers, got && got.states ? got.states : got);
        for (const [id, r] of Object.entries((got && got.replacements) || {})) { const x = replOf(r); if (x) repl[id.toLowerCase()] = x; }
      } catch (e) { ok = false; console.error('[tab-board] library pull check failed', e && (e.errorClass || e.name)); }
    }
    await lock.with(async () => {
      const s = load();
      for (const [id, st] of Object.entries(answers)) {
        if (st === 'pulled') { s.pulled[id] = s.pulled[id] || at; delete s.status[id]; } else if (!s.pulled[id]) s.status[id] = st === 'not_pulled' ? 'not_pulled' : 'unknown';
        if (repl[id]) s.repl[id] = repl[id]; else delete s.repl[id]; // answered now: the server's answer replaces the last one
      }
      Object.assign(s, { lastTry: at, failed: !ok }, ok ? { lastOk: at } : {});
      if (!lock.own()) throw Object.assign(new Error('The Library lock was lost, so the pull check was not saved.'), { why: 'lock' });
      writeAtomic(file, s, io);
    });
    cache = null;
    return { asked: ids.length, pulled: Object.values(answers).filter((x) => x === 'pulled').length, ok };
  }

  function build() {
    const s = load(), acct = me();
    const pulled = [], unchecked = [];
    for (const x of localVersions({ records, prompts, kindOf, io })) {
      if (s.pulled[x.versionId]) {
        const r = x.kind === 'installed' || x.kind === 'edited' ? replOf(s.repl[x.versionId]) : null; // only a copy in place is offered one
        pulled.push({ ...x, replacement: r, text: warningText(x, r) }); continue;
      }
      if (x.kind !== 'installed' && x.kind !== 'edited') continue;
      const other = !!(acct && x.account && x.account !== acct);
      if (other || !acct || s.status[x.versionId] === 'unknown') {
        const hint = other ? ' Sign in with the account that added it.' : !acct ? ' If you are signed out, sign in with the account that added it.' : '';
        unchecked.push({ key: x.key, where: x.where, name: x.name, text: `Tab Board cannot check "${x.name}" now.${hint}` });
      }
    }
    pulled.sort((a, b) => KIND[a.kind] - KIND[b.kind]);
    const last = s.failed && s.lastTry ? (s.lastOk ? `The last check for pulled versions did not finish. Tab Board last checked at ${central(s.lastOk)}.` : 'Tab Board could not check for pulled versions yet.') : '';
    return { warnings: pulled.map(({ key, where, name, kind, type, text, itemId, replacement }) => ({ key, where, name, kind, type, text, itemId: itemId || null, replacement })),
      unchecked, last, recall: pulled.length ? RECALL : '' };
  }

  function view() { if (!cache) { try { cache = build(); } catch (e) { console.error('[tab-board] library pull warning failed', e && (e.code || e.name)); cache = { warnings: [], unchecked: [], last: '', recall: '' }; } } return cache; }

  return {
    check,
    /** The warning model for the page, from what is saved on this computer. Cached until forget(). */
    view,
    /** LB4.4: item id -> the replacement offered for its copy in place ({ versionId, versionNumber }), for libupdate.js. */
    replacements() { const out = new Map(); for (const w of view().warnings) if (w.replacement && w.itemId) out.set(String(w.itemId).toLowerCase(), w.replacement); return out; },
    /** Called after every local change, so the next view reads the files again. */
    forget() { cache = null; },
    file,
  };
}

module.exports = { createPullWarnings, localVersions, central, GROUP, RECALL };
