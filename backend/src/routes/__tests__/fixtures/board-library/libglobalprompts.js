'use strict';
// Prompts added from Global (LB4.1, CC-20261201-hn2n; execution contract C6b, D11, D12 rule 7).
//
//   Where: in the SAME prompts.json as the person's own prompts (libprompts.js), under `library`, by item id. Each entry
//     keeps its current text, the exact version it came from, the approved sha256, the sha256 of the text as added, its
//     earlier versions (its backups), its change number and id, and its unsent changes. One rename saves all of it, so
//     prompts need no log (D12 rule 7).
//   C6b: a prompt from Global must pass P1 to P5 (the share check, libcheck.js) when it is added AND each time it is
//     used. A saved copy that was changed so it no longer passes is never typed; useCheck() says why.
//   D12 rule 2: right before the save that puts a Library version in place, statusOf(versionId) must be 'not_pulled'.
//   Remove marks the entry removed and keeps its text as a backup: nothing is deleted. An edited copy needs a separate
//     confirmation to remove or replace (rule 4). Rule 8: only unchanged Library backups beyond the newest five go.
//   D11: one current copy of each item; Add on an item already here says so and adds nothing.
//   Update and Restore (LB4.2): change only that prompt, each with one change number, in the same one file. Each earlier
//     version keeps its text, the version it came from and whether it was changed (D3).
// Failure: any refusal throws before the file is written; the file is either the old one or the new one.
const crypto = require('crypto');
const { checkShare } = require('./libcheck');
const { findingText } = require('./libshareprep');
const { recordChange } = require('./libinstallstate');
const { sha } = require('./librecord');

const KEEP = 5;
const fail = (why, msg, extra = {}) => { throw Object.assign(new Error(msg), { why, ...extra }); };
const edited = (e) => sha(e.text) !== e.textSha;
/** D3: an earlier version as kept in the entry: its text, the version it came from, and whether the person changed it. */
const backupOf = (e, at) => ({ text: e.text, name: e.name, versionId: e.versionId || null, versionNumber: Number.isInteger(e.versionNumber) ? e.versionNumber : null,
  approvedSha: e.approvedSha || null, textSha: e.textSha || null, kind: edited(e) ? 'edited' : 'exact', at });
/** What a kept version holds now: 'exact' only when it is still the approved text; a changed one is 'edited' or 'own'. */
const keptKind = (b) => (b.kind === 'exact' && (!b.textSha || sha(b.text) === b.textSha) ? 'exact' : b.versionId && b.kind !== 'own' ? 'edited' : 'own');

/** C6b: the prompt as it would be typed now, through the share check. { ok, reasons }. */
function useCheck(name, text) {
  const r = checkShare({ type: 'prompt', name, fields: {}, files: [{ path: 'prompt.md', text }] });
  const reasons = [...new Set(r.findings.filter((f) => f.level === 'block').map(findingText))];
  return { ok: !r.blocked, reasons };
}

/** Pure: the approved prompt from a verified envelope, or throws. */
function promptOf(envelope, sha256) {
  if (typeof envelope !== 'string' || sha(envelope) !== sha256) fail('hash', 'The download does not match its approved hash, so nothing was saved.');
  let env;
  try { env = JSON.parse(envelope); } catch { fail('hash', 'The download could not be read, so nothing was saved.'); }
  if (!env || env.v !== 1 || env.type !== 'prompt' || !Array.isArray(env.files) || env.files.length !== 1 || env.files[0].path !== 'prompt.md') fail('type', 'This is not a prompt.');
  const r = checkShare({ type: 'prompt', name: env.name, fields: env.fields || {}, files: env.files });
  if (r.blocked) fail('check', 'It does not pass the safety check, so it was not saved.', { findings: r.findings });
  return { name: String(env.name), text: String(env.files[0].text) };
}

const trim = (backups) => {
  const exact = backups.filter((b) => b.kind === 'exact').sort((a, b) => b.at - a.at).slice(KEEP);
  return backups.filter((b) => !exact.includes(b));
};

/**
 * LB4.2 Update: the version the person saw replaces this prompt's text, under its local name. The text there now is
 * kept as an earlier version. allowEdited: the separate confirmation when the person changed it (rule 4).
 * g: { prompts, mustBeLive, nameTaken, now, newId } from createGlobalPrompts.
 */
async function update(g, o) {
  const p = promptOf(o.envelope, o.sha256);
  const out = await g.prompts.change(async (_ps, lib) => {
    const e = lib[o.itemId];
    if (!e || e.removed) fail('gone', 'This prompt is not in your saved prompts any more, so there is nothing to update. Nothing was changed.');
    if (e.versionId === o.versionId && !edited(e)) return { result: { already: true, name: e.name } }; // updating twice
    if (edited(e) && !o.allowEdited) fail('confirm', 'You changed this prompt, so updating it needs your separate confirmation.');
    const check = useCheck(e.name, p.text);
    if (!check.ok) fail('check', 'It does not pass the safety check, so it was not saved.', { reasons: check.reasons });
    await g.mustBeLive(o.versionId); // right before the save (D12 rule 2)
    e.backups = trim([...e.backups, backupOf(e, g.now())]);
    Object.assign(e, { text: p.text, versionId: o.versionId, versionNumber: Number.isInteger(o.versionNumber) ? o.versionNumber : null, approvedSha: o.sha256, textSha: sha(p.text) });
    const c = { id: g.newId(), number: e.next, versionId: o.versionId, account: o.account || null };
    recordChange(e, c);
    return { library: lib, result: { updated: true, name: e.name, change: { id: c.id, number: c.number } } };
  });
  return out.result;
}

/**
 * LB4.2 Restore (D3, D12 rule 7): brings back ONLY this prompt's chosen earlier version; every other prompt stays as it
 * is. match(b) picks it. An unchanged Library version is checked right before the save; a changed one, or the person's
 * own text, is not. The text there now becomes an earlier version. A version no longer kept (already back) does nothing.
 */
async function restore(g, itemId, { match, allowEdited = false, account = null }) {
  const out = await g.prompts.change(async (ps, lib) => {
    const e = lib[itemId];
    const b = e && e.backups.find(match);
    if (!b) return { result: { already: true } };
    const kind = keptKind(b);
    if (!e.removed && edited(e) && !allowEdited) fail('confirm', 'You changed this prompt, so restoring an earlier version needs your separate confirmation.');
    if (e.removed && g.nameTaken(ps, lib, b.name, itemId)) fail('taken', `"${b.name}" is used by another saved prompt now, so it was not restored. Nothing was changed.`);
    if (kind === 'exact') await g.mustBeLive(b.versionId);
    const keep = e.backups.filter((x) => x !== b);
    if (!e.removed) keep.push(backupOf(e, g.now()));
    Object.assign(e, { text: b.text, name: b.name, removed: false, versionId: kind === 'own' ? null : b.versionId, versionNumber: kind === 'own' ? null : b.versionNumber ?? null,
      approvedSha: kind === 'own' ? null : b.approvedSha || null, textSha: kind === 'exact' ? sha(b.text) : kind === 'edited' ? b.textSha || null : null, backups: trim(keep) });
    const c = { id: g.newId(), number: e.next, versionId: e.versionId, account };
    recordChange(e, c);
    return { library: lib, result: { restored: true, kind, name: e.name, change: { id: c.id, number: c.number } } };
  });
  return out.result;
}

function createGlobalPrompts({ prompts, statusOf, now = Date.now, newId = () => crypto.randomUUID() }) {
  async function mustBeLive(versionId) {
    let s;
    try { s = await statusOf(versionId); } catch { s = 'unknown'; }
    if (s === 'pulled') fail('pulled', 'This version was pulled from Global, so it was not saved. Your prompts are as they were.');
    if (s !== 'not_pulled') fail('unchecked', 'Tab Board could not check that this version is still approved, so nothing was saved. Try again when Enterprise answers.');
  }
  const nameTaken = (ps, lib, name, itemId) => {
    const n = name.trim().toLowerCase();
    const own = ps.find((p) => p.name.toLowerCase() === n);
    if (own) return { by: 'own', id: own.id };
    const other = Object.values(lib).find((e) => !e.removed && e.itemId !== itemId && e.name.toLowerCase() === n);
    return other ? { by: 'library', itemId: other.itemId } : null;
  };

  /**
   * Add, or Replace with a backup. o: { itemId, versionId, sha256, envelope, account, name (a different name), replace:
   * { ownId } to replace the person's own prompt of that name (they confirmed it) }.
   */
  async function add(o) {
    const p = promptOf(o.envelope, o.sha256);
    const name = String(o.name || p.name).trim();
    const check = useCheck(name, p.text);
    if (!check.ok) fail('check', 'It does not pass the safety check, so it was not saved.', { reasons: check.reasons });
    const out = await prompts.change(async (ps, lib) => {
      const was = lib[o.itemId];
      if (was && !was.removed) return { result: { already: true, name: was.name } };
      const hit = nameTaken(ps, lib, name, o.itemId);
      let backups = was ? [...was.backups] : [], keep = ps;
      if (hit && !(o.replace && hit.by === 'own' && o.replace.ownId === hit.id)) return { result: { taken: hit, name } };
      if (hit) { const own = ps.find((x) => x.id === hit.id); backups.push({ text: own.text, name: own.name, versionId: null, kind: 'own', at: now() }); keep = ps.filter((x) => x.id !== hit.id); }
      await mustBeLive(o.versionId); // right before the save (D12 rule 2)
      const e = { itemId: o.itemId, id: was ? was.id : crypto.randomBytes(8).toString('hex'), name, text: p.text, versionId: o.versionId,
        versionNumber: Number.isInteger(o.versionNumber) ? o.versionNumber : null, approvedSha: o.sha256,
        textSha: sha(p.text), removed: false, next: was ? was.next : 1, changes: was ? was.changes : [], backups: trim(backups), applied: was ? was.applied || [] : [] };
      const c = { id: newId(), number: e.next, versionId: o.versionId, account: o.account || null };
      recordChange(e, c);
      return { prompts: keep, library: { ...lib, [o.itemId]: e }, result: { added: true, name, change: { id: c.id, number: c.number } } };
    });
    return out.result;
  }

  /** Remove: the entry is kept as removed, its text as a backup; nothing is deleted. allowEdited: the separate confirmation. */
  async function remove(itemId, { account = null, allowEdited = false } = {}) {
    const out = await prompts.change(async (_ps, lib) => {
      const e = lib[itemId];
      if (!e || e.removed) return { result: { already: true } };
      if (edited(e) && !allowEdited) fail('confirm', 'You changed this prompt, so removing it needs your separate confirmation.');
      e.backups = trim([...e.backups, backupOf(e, now())]);
      const c = { id: newId(), number: e.next, versionId: null, account };
      e.removed = true; e.versionId = null;
      recordChange(e, c);
      return { library: lib, result: { removed: true, change: { id: c.id, number: c.number } } };
    });
    return out.result;
  }

  const g = { prompts, mustBeLive, nameTaken, now, newId };
  return {
    add, remove, useCheck, edited, keptKind,
    update: (o) => update(g, o),
    restore: (itemId, o) => restore(g, itemId, o),
    /** Every Global prompt entry, removed ones too (their earlier versions can be restored). */
    all: () => Object.values(prompts.list().library || {}),
    /** The Global prompts now on this computer (not removed). */
    list: () => Object.values(prompts.list().library || {}).filter((e) => !e.removed),
    /** The reporter's store (librecord.createReporter). */
    store: {
      list: async () => Object.values(prompts.list().library || {}).map((e) => [e.itemId, e, e.removed ? null : e.versionId]),
      update: (itemId, fn) => prompts.change(async (_ps, lib) => { const e = lib[itemId]; if (!e) return { result: null }; fn(e, e.removed ? null : e.versionId); return { library: lib, result: null }; }),
    },
  };
}

module.exports = { createGlobalPrompts, useCheck, promptOf, KEEP };
