'use strict';
// Add to mine and Remove on the Library page (LB4.1, CC-20261201-hn2n; execution contract C6b, C12, C13, D11, D12).
//
//   Add: POST /api/board/library/installs/download returns the live version the person may see now (the server checks the
//     gate and audience again and saves the grant first). The board then checks EVERYTHING again before writing: the
//     sha256 of the exact envelope, the share safety check (libcheck.js, with P1 to P5 for a prompt), the paths and
//     links (libinstall.js), and right before the rename or save, the version's pull status (D12 rule 2).
//   Name taken: the panel offers Compare, Keep mine, Use a different name, or Replace with a backup. Replace always asks
//     first, and asks again, separately, when the folder there is the person's own work or a changed copy (rule 4).
//   Remove (from Mine): the whole folder moves to backups (a prompt is kept as removed, its text as a backup). Nothing is
//     deleted. A changed copy needs a separate confirmation.
//   Reports (D11): after each change, and at each check, the reporter sends what is installed now (librecord.js).
//   Pull warning (D11, D12 rule 3; 1.46.1): at each check, libpullwarn.js asks about every version on this computer and
//     saves what it learns there, so the warning in view().pulls also shows offline and after a restart. LB4.4: the
//     status answer also names the replacement the person may see, and libupdate.js offers it (Compare, then Update).
//   Update available, Compare, Update, Keep mine and Restore previous (LB4.2): libupdate.js, with this module's download,
//     status and report. Each version added here is kept as its exact envelope (libupdate originals), for the three-way
//     comparison later. The download keeps the version number, so an older version is never offered as an update. An
//     Update or Restore to a pulled version is refused by the status check right before its final rename (D12 rule 2).
//   Never: run a file, open a Claude tab, or type anything. After an install the board says how Claude Code picks the
//     skill up (Claude Code docs, "Edit a skill during a session", read 2026-12-02): it watches the skills folder and
//     picks up a new skill in open tabs; if it does not appear, /reload-skills or a new tab; a conversation that already
//     used a skill keeps the text it read.
// Failure: every refusal leaves the person's files as they were and says why in the panel. A lost answer to a download
// wrote nothing. Nothing retries by itself except reports, at the next check. One action at a time per window.
const path = require('path');
const { createLock } = require('./liblock');
const { createRecords, createReporter, skillStore, accountCode } = require('./librecord');
const { createInstaller } = require('./libinstall');
const { createGlobalPrompts } = require('./libglobalprompts');
const { createUpdates } = require('./libupdate');
const choices = require('./libaddchoices');
const { createPullWarnings } = require('./libpullwarn');

const DOWNLOAD = '/api/board/library/installs/download', STATUS = '/api/board/library/installs/status';
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHECK_MS = 60e3;
const PICKUP = 'Claude Code picks up a new skill in open tabs. If it does not appear, type /reload-skills in that tab or open a new one. A conversation that already used a skill keeps the text it read. Tab Board does not open a tab for you.';

/** What a failed download says. Never the server's own text. */
function downloadError(e) {
  const cls = e && (e.serverClass || e.errorClass);
  return {
    NotFound: 'It is no longer in Global, or it is no longer shared with you. Nothing was written.',
    LiveVersionChanged: 'A newer version is in Global now. Read it again, then add it. Nothing was written.',
    LibraryClosed: 'The Library is not open to you now. Nothing was written.',
    TimeoutError: 'Enterprise did not answer in time. Nothing was written. Try again.', UpstreamUnavailable: 'Enterprise could not be reached. Nothing was written. Try again.',
    AuthError: 'Sign in on the Enterprise page first. Nothing was written.',
  }[cls] || 'It could not be added (' + String(cls || 'error').slice(0, 30) + '). Nothing was written.';
}
/** A download answer the board can use, or null. */
function checkDownload(d, id, versionId) {
  if (!d || typeof d !== 'object' || String(d.itemId).toLowerCase() !== id || String(d.versionId).toLowerCase() !== versionId.toLowerCase()) return null;
  if (!['skill', 'prompt'].includes(d.type) || typeof d.envelope !== 'string' || d.envelope.length > 4 * 1024 * 1024 || !/^[0-9a-f]{64}$/.test(String(d.sha256))) return null;
  return { itemId: id, versionId: String(d.versionId).toLowerCase(), versionNumber: Number.isInteger(d.versionNumber) ? d.versionNumber : null, type: d.type, name: String(d.name), sha256: d.sha256, envelope: d.envelope };
}

/** Library facts for one Mine item: { kind, itemId } when it came from Global, else null. */
function libOf(records, item) {
  if (item.type === 'prompt' && item.lib) return { kind: 'prompt', itemId: item.lib };
  if (item.type !== 'skill' || !item.where) return null;
  try { const r = Object.values(records.load().items).find((x) => x.folder && x.folder.toLowerCase() === String(item.where).toLowerCase()); return r ? { kind: 'skill', itemId: r.itemId } : null; } catch { return null; }
}

/**
 * One Library change at a time inside this window, in the order asked (D12 rule 6). The lock itself refuses a second
 * take by the same window, so without this a report that finishes while an Add runs would fail instead of waiting.
 */
function inTurn(lock) {
  let chain = Promise.resolve();
  return { ...lock, own: () => lock.own(), with(fn) { const run = chain.then(() => lock.with(fn)); chain = run.then(() => undefined, () => undefined); return run; } };
}

/**
 * Who and where (D11): the device id, the signed-in account's code, and the pull status. st keeps the device id and the
 * account code in memory. The account code is kept only for the sign-in token it was read with, so signing in as
 * another account (A, then B, then A) gives each change to the account that was signed in when it was made.
 */
function identity({ ent, lock, records, st }) {
  /** The device id, made once under the lock. Kept in memory after that, because the status check runs inside the lock. */
  async function deviceOf() { if (!st.device) st.device = await lock.with(async () => records.device(records.load())); return st.device; }
  async function account() {
    let token = null;
    try { if (!(await ent.signedIn())) { st.me = null; return null; } token = typeof ent.token === 'function' ? await ent.token() : null; } catch { return null; }
    if (st.me && st.meToken === token) return st.me;
    try { const who = await ent.get('/api/board/me'); st.me = who && who.email ? accountCode(who.email) : null; st.meToken = token; } catch { st.me = null; }
    return st.me;
  }
  /**
   * { states: { id: 'pulled' | 'not_pulled' | 'unknown' }, replacements } for up to 100 version ids. replacements (LB4.4):
   * the server's, for pulled ids only; the pull warning checks each one. Throws when Enterprise does not answer.
   */
  async function detail(ids, device = st.device) {
    if (!device) return { states: Object.fromEntries(ids.map((x) => [x, 'unknown'])), replacements: {} };
    const d = await ent.get(`${STATUS}?device=${device}&versions=${encodeURIComponent(ids.join(','))}`); // the client allows no bare ','
    const states = Object.fromEntries(ids.map((x) => { const s = d && d.versions && d.versions[x.toLowerCase()]; return [x, ['pulled', 'not_pulled'].includes(s) ? s : 'unknown']; }));
    const r = d && d.replacements && typeof d.replacements === 'object' ? d.replacements : {};
    return { states, replacements: Object.fromEntries(ids.filter((x) => states[x] === 'pulled' && r[x.toLowerCase()]).map((x) => [x, r[x.toLowerCase()]])) };
  }
  const statuses = async (ids, device) => (await detail(ids, device)).states;
  // st.device is always set here: every action reads the device id before it takes the lock.
  const statusOf = async (versionId) => (await statuses([versionId]))[versionId];
  return { deviceOf, account, statusOf, statuses: async (ids) => statuses(ids, await deviceOf()), detail: async (ids) => detail(ids, await deviceOf()) };
}

/** One checked download of the exact version asked for. Throws an Error whose message the panel can show. */
async function downloadOf(ent, device, itemId, versionId) {
  let raw;
  try { raw = await ent.post(DOWNLOAD, { itemId, versionId, deviceId: device }); } catch (e) { throw Object.assign(new Error(downloadError(e)), { serverClass: e && e.serverClass }); }
  const dl = checkDownload(raw, itemId, versionId);
  if (!dl) throw new Error('Enterprise sent an answer the board could not read. Nothing was written.');
  return dl;
}

/** Each board update: recovery, missing copies, the pull check, reports and update offers, at most once a minute. */
async function tickAdder(c) {
  const { st, now, records, fsio, gp, prompts, installer, pulls } = c;
  if (st.busy || now() < st.nextCheck) return;
  st.nextCheck = now() + CHECK_MS;
  // Nothing was ever added on this computer: nothing to recover, check or report, and no request is made.
  const P = records.places, has = (p) => { try { (fsio || require('fs')).lstatSync(p); return true; } catch { return false; } };
  if (!has(P.file) && !has(P.logs) && !(gp && Object.keys(prompts.list().library || {}).length)) return;
  const acct = await c.account();
  try {
    const r = await installer.recover();
    st.unclear = r.unclear;
    await installer.reconcile(acct);
  } catch (e) { console.error('[tab-board] library check failed', e && (e.why || e.code || e.name)); }
  try { await pulls.check(acct); } catch (e) { console.error('[tab-board] library pull check failed', e && (e.why || e.code || e.name)); }
  pulls.forget(); c.onChange();
  await c.report();
  await c.updates.tick(); // LB4.2: update offers, from Global's list and the status route
}

async function handleAdder(c, m) {
  const { st } = c;
  if (m.type === 'lgadd' && typeof m.id === 'string' && typeof m.versionId === 'string') await c.add(m.id.toLowerCase(), m.versionId);
  else if (m.type === 'lgaddpick' && ['compare', 'keep', 'rename', 'replace'].includes(m.choice)) await choices.pick(c, m.choice);
  else if (m.type === 'lgaddclose') { st.notice = ''; st.problem = ''; c.onChange(); }
  else if (m.type === 'lgaddsettle' && typeof m.id === 'string' && st.unclear.some((u) => u.id === m.id)) {
    try { st.unclear = (await c.installer.settle(m.id)).unclear; } catch (e) { st.problem = 'That could not be marked as checked (' + String((e && (e.why || e.code)) || 'error').slice(0, 30) + ').'; }
    c.onChange();
  }
}

/**
 * claudeDir: the person's Claude folder. ent: the Enterprise client. prompts: libprompts. ui: { confirm, ask, info, warn }.
 * fsio, hooks: injectable for tests (libinstall.js).
 */
function createAdder({ claudeDir, ent, prompts, ui, onChange = () => {}, now = Date.now, fsio, hooks, lock: given = createLock({ claudeDir }) }) {
  const lock = inTurn(given);
  const records = createRecords({ claudeDir, ...(fsio ? { io: fsio } : {}), now });
  const st = { busy: false, pending: null, notice: '', problem: '', unclear: [], nextCheck: 0, me: null };
  const { deviceOf, account, statusOf, statuses, detail } = identity({ ent, lock, records, st });
  const installer = createInstaller({ claudeDir, records, lock, statusOf, now, ...(fsio ? { io: fsio } : {}), ...(hooks ? { hooks } : {}) });
  const gp = prompts ? createGlobalPrompts({ prompts, statusOf, now }) : null;
  const pulls = createPullWarnings({ records, prompts, lock, kindOf: installer.kindOf, ask: detail, me: () => st.me, now, ...(fsio ? { io: fsio } : {}) });
  const reporter = createReporter({ stores: [skillStore(records, lock), ...(gp ? [gp.store] : [])], ent, account, deviceOf });
  const report = () => reporter.send().catch((e) => console.error('[tab-board] library report failed', e && (e.errorClass || e.name)));
  const say = (notice, problem = '') => { st.notice = notice; st.problem = problem; pulls.forget(); onChange(); };
  const download = async (itemId, versionId) => downloadOf(ent, await deviceOf(), itemId, versionId);
  // LB4.2: Update and Restore change what is on this computer, so the local pull warning is rebuilt after each.
  // LB4.4: a pulled copy in place is offered the replacement the pull warning knows (pulls.replacements()).
  const updates = createUpdates({ ent, records, installer, gp, statusMany: statuses, download, deviceOf, account, report, ui, claudeDir, replacements: () => pulls.replacements(),
    onChange: () => { pulls.forget(); onChange(); }, now, ...(fsio ? { io: fsio } : {}) });

  /** One install attempt with a verified download. name: a different local name, or undefined. replace: confirmed kinds. */
  async function put(dl, acct, { name, replace } = {}) {
    const input = { itemId: dl.itemId, versionId: dl.versionId, versionNumber: dl.versionNumber, sha256: dl.sha256, envelope: dl.envelope, account: acct, name };
    if (dl.type === 'prompt') {
      const r = await gp.add({ ...input, ...(replace ? { replace } : {}) });
      if (r.already) return say(`"${r.name}" from Global is already in your saved prompts. Nothing was added.`);
      if (r.taken) { st.pending = { dl, taken: { name: r.name, by: r.taken.by, ownId: r.taken.id } }; return say(''); }
      st.pending = null; updates.originals.save(dl); updates.soon(); report();
      return say(`"${r.name}" is in your saved prompts on this computer. It is checked again each time you use it.`);
    }
    const r = replace ? await installer.replace(input, replace) : await installer.add(input);
    st.pending = null; updates.originals.save(dl); updates.soon(); report();
    const shown = path.basename(r.path);
    return say(`"${shown}" is in your skills folder (${r.path})${r.backup ? '. The one that was there is in backups: ' + r.backup : ''}. ${PICKUP}`);
  }
  function refused(e, dl) {
    if (e && e.why === 'taken' && dl) { st.pending = { dl, taken: installer.taken(JSON.parse(dl.envelope).name) }; return say(''); }
    const reasons = e && Array.isArray(e.reasons) ? ' ' + e.reasons.join(' ') : '';
    return say('', (e && e.why ? e.message : 'It could not be added (' + String((e && (e.code || e.name)) || 'error').slice(0, 30) + '). Your files are as they were.') + reasons);
  }

  async function add(id, versionId) {
    if (st.busy || !ID.test(id) || !ID.test(versionId)) return;
    st.busy = true; st.pending = null; say('Adding...');
    let dl = null;
    try {
      const acct = await account();
      try { dl = await download(id, versionId); } catch (e) { return say('', e.message); }
      if (dl.type === 'prompt' && !gp) return say('', 'Saved prompts are off in this window.');
      await put(dl, acct);
    } catch (e) { refused(e, dl); } finally { st.busy = false; onChange(); }
  }

  // The name-taken choices, Remove, the check and the messages live in libaddchoices.js and above, sharing this context.
  const c = { st, say, put, refused, add, account, ui, claudeDir, prompts, records, installer, gp, pulls, report, onChange, now, fsio, updates };
  return {
    libOf: (item) => libOf(records, item),
    globalPrompts: gp,
    view: () => ({ busy: st.busy, notice: st.notice, problem: st.problem, unclear: st.unclear, pulls: pulls.view(), updates: updates.view(),
      pending: st.pending && { id: st.pending.dl.itemId, type: st.pending.dl.type, name: st.pending.taken.name, where: st.pending.taken.path || '', compare: st.pending.compare || null } }),
    tick: () => tickAdder(c),
    handle: (m) => handleAdder(c, m),
    remove: (lib) => choices.removeLib(c, lib, ID),
    reporter, installer, records, statusOf, pulls, updates, PICKUP,
  };
}

module.exports = { createAdder, downloadError, checkDownload, PICKUP };
