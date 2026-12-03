'use strict';
// Putting a Library skill in place, replacing it and removing it, without ever overwriting or deleting the person's work
// (LB4.1, CC-20261201-hn2n; execution contract C13, T2, T9, D11, D12 rules 2, 4, 5, 6 and 8).
//
//   Where: the new folder is written in <Claude folder>/tab-board/library/staging/<random>, checked file by file against
//     the approved hashes, and only then renamed into <Claude folder>/skills/<name>. Backups go to .../library/backups.
//     Staging, backups and logs are never inside a skills or commands folder (C13), and everything is on one drive: if
//     the staging and skills folders are on different drives, nothing is written.
//   Links (libinstallfs.js): right before EACH rename, every folder from the Claude folder down to both ends is checked
//     again (C13). A path over 259 characters is refused on Windows. Names are compared ignoring case.
//   Pulled (D12 rule 2): right before the rename that puts a Library version in place, statusOf(versionId) must say
//     'not_pulled'. Pulled or unknown stops the action and leaves the person's files as they were. For Replace that is
//     AFTER the old folder went to backups (1.46.1), so the old one is put back at once by D12 rule 5 (d). A pull after
//     this check is D12 rule 3: the copy stays and the pull warning (libpullwarn.js) shows it at the next check.
//   Lock (D12 rule 6): lock.own() is checked right before EACH rename (libinstallfs.js rename, recovery's put-back and
//     settle) and each save, on every platform. A lost lock stops the action; the log stays for the next check.
//   One rename each (D12 rule 4): Add renames a complete folder into place. Replace renames the current folder into
//     backups, then the new one into place; if the second rename fails, the old one is put back. Remove renames the whole
//     folder into backups and deletes nothing.
//   Log (D12 rule 5): before the first rename, a log names the action, every path, each folder's device and inode, what
//     each folder holds (exact, edited or own work) and the new change number and id. When the action finishes, the record
//     and its change number are saved in one file, and only then is the log deleted. libinstallrecover.js applies D12's
//     table; while a change is unclear, no other action runs until the person has checked it (settle).
//   Lock (D12 rule 6): every action and recovery runs under the one Library lock, reads the record and the files again
//     after taking it, and runs recovery first.
//   Update and Restore (LB4.2): Update is Replace on this item's own copy, under its local name, and refuses when the
//     copy is gone or was renamed. Restore puts one listed backup back (the copy in place first goes to backups); an
//     unchanged Library backup gets the status check, the person's own work or a changed copy does not (D3). Each makes
//     one change number (D11). A Restore of a backup that is no longer listed (already back) changes nothing.
//   Never run: nothing here executes a file or opens a tab. Files are only read, written and renamed.
// Failure: any error before the first rename removes only this action's own staging folder and changes nothing else.
// The person's files are never deleted by any path here; only an unchanged Library copy in backups that is outside the
// newest five may be removed (rule 8).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { checkShare } = require('./libcheck');
const { sha } = require('./librecord');
const { applyRecord, cleanBackups } = require('./libinstallstate');
const { createGuard, InstallError, WIN_MAX, PART } = require('./libinstallfs');
const { createRecovery } = require('./libinstallrecover');

/** Parses and checks an approved envelope; returns { name, files, approvedSha, fileShas } or throws InstallError. */
function prepare({ envelope, sha256, name }) {
  if (typeof envelope !== 'string' || sha(envelope) !== sha256) throw new InstallError('hash', 'The download does not match its approved hash, so nothing was written.');
  let env;
  try { env = JSON.parse(envelope); } catch { throw new InstallError('hash', 'The download could not be read, so nothing was written.'); }
  if (!env || env.v !== 1 || env.type !== 'skill' || !Array.isArray(env.files)) throw new InstallError('type', 'This is not a skill, so it was not added to your skills folder.');
  const want = name || env.name;
  // Before the safety check too: the folder name must be one plain part, so it can never leave the skills folder.
  if (typeof want !== 'string' || !PART.test(want) || /^\.+$/.test(want)) throw new InstallError('path', 'That name cannot be a folder name, so nothing was written.');
  const files = env.files.map((f) => ({ path: String(f.path), text: String(f.text) }));
  if (want !== env.name) { // Use a different name: only the folder and the SKILL.md name line change (L15, L16).
    const top = files.find((f) => f.path === 'SKILL.md');
    if (!top) throw new InstallError('check', 'This skill has no SKILL.md.');
    const lines = top.text.split('\n'), end = lines.indexOf('---', 1);
    const at = lines.findIndex((l, i) => i > 0 && i < end && /^name:/.test(l));
    if (at < 0) throw new InstallError('check', 'The name line in SKILL.md could not be found, so it cannot be renamed.');
    lines[at] = 'name: ' + want;
    top.text = lines.join('\n');
  }
  const r = checkShare({ type: 'skill', name: want, fields: env.fields || {}, files });
  if (r.blocked) throw Object.assign(new InstallError('check', 'It does not pass the safety check, so nothing was written.'), { findings: r.findings });
  for (const f of files) if (!f.path.split('/').every((p) => PART.test(p) && !/^\.+$/.test(p))) throw new InstallError('path', 'A file path is not allowed, so nothing was written.');
  return { name: want, files, approvedSha: sha256, fileShas: Object.fromEntries(files.map((f) => [f.path, sha(f.text)])) };
}

const DRIVE = 'The skills folder is on another drive than the Claude folder, so nothing was written.';
const backupName = (c, name) => path.join(c.g.P.backups, `${name}-${c.now()}-${crypto.randomBytes(3).toString('hex')}`);
const changeOf = (log) => ({ id: log.changeId, number: log.number });

/** D12 rule 2, right before the rename that puts a Library version in place. */
async function mustBeLive(c, versionId) {
  let s;
  try { s = await c.statusOf(versionId); } catch { s = 'unknown'; }
  if (s === 'pulled') throw new InstallError('pulled', 'This version was pulled from Global, so it was not added. Your files are as they were.');
  if (s !== 'not_pulled') throw new InstallError('unchecked', 'Tab Board could not check that this version is still approved, so nothing was changed. Try again when Enterprise answers.');
}

/** Runs fn(dir) with a staged copy; removes the staged copy if it is still there when fn fails. */
async function withStaged(c, prep, fn) {
  const dir = await c.g.stage(prep);
  try { return await fn(dir); } catch (e) { if (c.g.idOf(dir)) c.io.rmSync(dir, { recursive: true, force: true }); throw e; }
}

async function addIn(c, state, input, prep) {
  const mine = state.items[input.itemId];
  if (mine && mine.folder && c.g.idOf(mine.folder) !== null) { // D11: one current copy of each item per Claude folder
    throw Object.assign(new InstallError('already', `This item is already in your skills folder, at ${mine.folder}.`), { where: mine.folder });
  }
  const dest = path.join(c.g.skills, prep.name), there = c.g.taken(prep.name);
  if (there) throw new InstallError('taken', `"${there.name}" is already in your skills folder.`);
  c.g.mkdirChecked(c.g.skills);
  return withStaged(c, prep, async (dir) => {
    if (!c.g.oneDrive(dir)) throw new InstallError('drive', DRIVE);
    const log = c.newLog(state, 'add', { itemId: input.itemId, versionId: input.versionId, versionNumber: input.versionNumber ?? null, account: input.account || null, name: prep.name, dest, staging: dir,
      newId: c.g.idOf(dir), newKind: 'exact', approvedSha: prep.approvedSha, files: prep.fileShas });
    // A refusal here is (a) "nothing": commit() settles the log at once and no change number is used.
    await c.commit(state, log, async () => { await c.live(input.versionId); await c.g.rename(dir, dest); });
    return { path: dest, change: changeOf(log) };
  });
}

/** What the log keeps about the folder that goes to backups (D3, D12 rule 5): its id, kind and the version it came from. */
const oldOf = (c, place, rec, oldKind) => ({ oldId: c.g.idOf(place), oldKind, oldItemId: rec ? rec.itemId : null, oldVersionId: rec ? rec.versionId : null,
  oldVersionNumber: rec && Number.isInteger(rec.versionNumber) ? rec.versionNumber : null, oldApprovedSha: rec ? rec.approvedSha || null : null, oldFiles: rec ? rec.files : null });
const CONFIRM = 'The folder there holds changes, so it needs your separate confirmation.';

/** Replace and Update: the folder at `place` goes to backups, then the checked new copy goes into its place. */
function swapStaged(c, state, action, input, prep, place, rec, oldKind) {
  return withStaged(c, prep, async (dir) => {
    c.g.mkdirChecked(c.g.P.backups);
    if (!c.g.oneDrive(dir, c.g.P.backups)) throw new InstallError('drive', DRIVE);
    const backup = backupName(c, path.basename(place));
    const log = c.newLog(state, action, { itemId: input.itemId, versionId: input.versionId, versionNumber: input.versionNumber ?? null, account: input.account || null,
      name: prep.name, dest: place, staging: dir, backup, ...oldOf(c, place, rec, oldKind), newId: c.g.idOf(dir), newKind: 'exact', approvedSha: prep.approvedSha, files: prep.fileShas });
    // The status is checked BETWEEN the two renames, right before the one that puts the new version in place (D12
    // rule 2). If it refuses, or the second rename fails, commit() runs D12 rule 5's table at once: (d) puts the old back.
    await c.commit(state, log, async () => { await c.g.rename(place, backup); await c.live(input.versionId); await c.g.rename(dir, place); });
    return { path: place, backup, change: changeOf(log) };
  });
}

async function replaceIn(c, state, input, prep, allow) {
  const there = c.g.taken(prep.name);
  if (!there) throw new InstallError('gone', 'There is nothing to replace any more. Press Add to mine again.');
  const rec = Object.values(state.items).find((r) => r.folder && c.g.same(r.folder, there.path));
  const oldKind = c.g.kindOf(there.path, rec);
  if (oldKind !== 'exact' && !allow.includes(oldKind)) throw new InstallError('confirm', CONFIRM);
  return swapStaged(c, state, 'replace', input, prep, there.path, rec, oldKind);
}

/** LB4.2 Update: this item's own copy, wherever it is and under its local name, becomes the version the person saw. */
async function updateIn(c, state, input, prep, allow) {
  const rec = state.items[input.itemId];
  if (!rec || !rec.folder || c.g.idOf(rec.folder) === null) throw new InstallError('gone', 'Your copy is not in your skills folder any more, so there is nothing to update. Nothing was changed.');
  if (path.basename(rec.folder).toLowerCase() !== prep.name.toLowerCase()) throw new InstallError('changed', 'Your copy changed while you were comparing. Nothing was changed. Compare again.');
  const oldKind = c.g.kindOf(rec.folder, rec);
  if (rec.versionId === input.versionId && oldKind === 'exact') return { already: true, path: rec.folder }; // updating twice
  if (oldKind !== 'exact' && !allow.includes(oldKind)) throw new InstallError('confirm', 'You changed this skill, so updating it needs your separate confirmation.');
  return swapStaged(c, state, 'update', input, prep, rec.folder, rec, oldKind);
}

/** Where a backup goes back to, and what is in that place now. Throws when it cannot go back. */
function restorePlace(c, rec, b) {
  const place = rec.folder && c.g.idOf(rec.folder) !== null ? rec.folder : null;
  const dest = place || (b.place && c.g.same(path.dirname(b.place), c.g.skills) ? b.place : path.join(c.g.skills, path.basename(rec.folder || b.place || rec.name)));
  if (!PART.test(path.basename(dest)) || /^\.+$/.test(path.basename(dest))) throw new InstallError('path', 'That backup has no folder name it can go back under, so nothing was changed.');
  if (!place && c.g.taken(path.basename(dest))) throw new InstallError('taken', `"${path.basename(dest)}" is in your skills folder now, so the backup was not put back. Nothing was changed.`);
  return { place, dest };
}

/**
 * LB4.2 Restore (D3, D12 rules 2, 4 and 5): one backup goes back. The copy in place now, if any, goes to backups first.
 * An unchanged Library backup gets the status check right before the rename that puts it in place (after the copy there
 * went to backups, as Replace does; a refusal puts that copy back by rule 5 (d)). The person's own work or a changed copy
 * needs no check. A backup that is no longer listed was already put back: nothing happens.
 */
async function restoreIn(c, state, { itemId, backup: from, account }, allow) {
  const rec = state.items[itemId];
  const b = rec && (rec.backups || []).find((x) => typeof from === 'string' && c.g.same(x.path, from));
  if (!b) return { already: true };
  if (!c.g.same(path.dirname(b.path), c.g.P.backups)) throw new InstallError('path', 'That backup is not in the backups folder, so nothing was changed.');
  const srcId = c.g.idOf(b.path);
  if (srcId === null || srcId === 'error') throw new InstallError('gone', 'That backup is not in the backups folder any more, so nothing was changed.');
  const kind = c.g.backupKind(b), { place, dest } = restorePlace(c, rec, b);
  const oldKind = place ? c.g.kindOf(place, rec) : null;
  if (place && oldKind !== 'exact' && !allow.includes(oldKind)) throw new InstallError('confirm', CONFIRM);
  c.g.mkdirChecked(c.g.P.backups);
  if (!c.g.oneDrive(c.g.P.backups)) throw new InstallError('drive', DRIVE);
  const backup = place ? backupName(c, path.basename(place)) : null;
  const log = c.newLog(state, 'restore', { itemId, versionId: kind === 'own' ? null : b.versionId, versionNumber: kind === 'own' ? null : b.versionNumber ?? null,
    account: account || null, name: path.basename(dest), dest, source: b.path, backup, ...(place ? oldOf(c, place, rec, oldKind) : { oldId: null }),
    newId: srcId, newKind: kind, approvedSha: kind === 'own' ? null : b.approvedSha || null, files: kind === 'own' ? null : b.files });
  await c.commit(state, log, async () => {
    if (place) await c.g.rename(place, backup);
    if (kind === 'exact') await c.live(b.versionId); // D12 rule 2; the person's own work or a changed copy needs no check
    await c.g.rename(b.path, dest);
  });
  return { path: dest, backup, kind, change: changeOf(log) };
}

async function removeIn(c, state, { itemId, account }, allow) {
  const rec = state.items[itemId];
  if (!rec || !rec.folder || c.g.idOf(rec.folder) === null) return { already: true };
  const kind = c.g.kindOf(rec.folder, rec);
  if (kind !== 'exact' && !allow.includes(kind)) throw new InstallError('confirm', 'You changed or added files in this skill, so removing it needs your separate confirmation.');
  c.g.mkdirChecked(c.g.P.backups);
  const backup = backupName(c, path.basename(rec.folder));
  const log = c.newLog(state, 'remove', { itemId, versionId: null, account: account || null, name: rec.name, dest: rec.folder, backup, ...oldOf(c, rec.folder, rec, kind) });
  await c.commit(state, log, () => c.g.rename(rec.folder, backup));
  return { backup, change: changeOf(log) };
}

function createInstaller({ claudeDir, io = fs, records, lock, statusOf, hooks = { at: () => {} }, platform = process.platform, now = Date.now }) {
  const g = createGuard({ claudeDir, io, platform, hooks, own: () => lock.own() });
  const rc = createRecovery({ g, io, records, lock, now });
  const c = { g, io, statusOf, now };
  /** D12 rule 2, then a hook point for tests: anything after it is "a pull between the last check and the rename". */
  c.live = async (versionId) => { await mustBeLive(c, versionId); await hooks.at('checked'); };
  c.newLog = (state, action, o) => ({ action, changeId: records.newId(), number: (state.items[o.itemId] || {}).next || 1, at: now(), ...o });
  /** The shared tail of every action: log, renames, record, log deleted. */
  c.commit = async (state, log, steps) => {
    g.mustOwn();
    records.writeLog(log);
    await hooks.at('logged');
    try { await steps(); } catch (e) {
      // A rename failed: D12 rule 5's table settles it now (usually "nothing": the old folder is where it was), so the
      // log does not wait for the next check. If even that fails, the log stays and the next check tries again.
      try { rc.recoverNow(); } catch (x) { console.error('[tab-board] library recovery after a failed rename', x && (x.why || x.code)); }
      throw e;
    }
    await hooks.at('renamed');
    g.mustOwn();
    applyRecord(state, log);
    records.save(state);
    await hooks.at('recorded');
    records.removeLog(log.changeId);
    if (cleanBackups(io, state, log.itemId).length) records.save(state);
  };
  /** Runs one action under the lock, after recovery. D12 rule 5 (e): nothing runs while a change is unclear. */
  const locked = (fn) => lock.with(async () => {
    if (rc.recoverNow().unclear.length) throw new InstallError('unclear', 'An earlier change did not finish and Tab Board cannot tell how to finish it. Check the folders it lists, then press Done, I checked.');
    return fn(records.load());
  });
  return {
    add: async (input) => { const prep = prepare(input); return locked((s) => addIn(c, s, input, prep)); },
    /** allow: the kinds the person confirmed separately ('edited', 'own'). */
    replace: async (input, allow = []) => { const prep = prepare(input); return locked((s) => replaceIn(c, s, input, prep, allow)); },
    /** LB4.2. input.name: the copy's local folder name, so a copy added under a different name keeps it. */
    update: async (input, allow = []) => { const prep = prepare(input); return locked((s) => updateIn(c, s, input, prep, allow)); },
    /** LB4.2. input: { itemId, backup (its path, as listed in the record), account }. */
    restore: async (input, allow = []) => locked((s) => restoreIn(c, s, input, allow)),
    remove: async (input, allow = []) => locked((s) => removeIn(c, s, input, allow)),
    reconcile: rc.reconcile, settle: rc.settle, recover: rc.recover,
    taken: g.taken, kindOf: g.kindOf, backupKind: g.backupKind, places: g.P, skills: g.skills, InstallError,
  };
}

module.exports = { createInstaller, prepare, InstallError, WIN_MAX };
