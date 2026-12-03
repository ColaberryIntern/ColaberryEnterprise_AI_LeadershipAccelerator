'use strict';
// Update available, Compare, Update, Keep mine and Restore previous on the Library page (LB4.2, CC-20261201-hn2n;
// execution contract C12, C13, D3, D11, D12 rules 2, 4, 5, 7 and 8; M0 Q2 = C: nothing updates without a click).
//
//   Offers: at most every 10 minutes (and right after any Library change), the board reads Global's list
//     (GET /api/board/library/items, the pages it needs, at most 20) for the items it has: skills in installs.json and
//     prompts from Global in prompts.json. An item whose live version differs from the one here is offered when the live
//     one is NEWER. An OLDER live version is offered only when the version here was pulled (the status route, D11), so a
//     newer copy is never offered an older version for any other reason. Nothing is downloaded to make an offer.
//     LB4.4: a pulled copy in place is also offered the replacement the pull warning learned (libpullwarn.js, from the
//     status route: only a version the server says this person may see now), so the offer shows before the next check.
//   Compare: downloads the offered version (the same route as Add, which saves the grant first, C12, and checks the
//     sha256), then compares it with what is on this computer (libcompare.compareUpdate). An unchanged copy is compared
//     two ways. A copy the person changed is compared THREE ways (the version they added, their copy, the new version)
//     when that version is kept on this computer (originals, below); otherwise two ways, and the page says so.
//   Update: only after Compare, for the version that was compared. It refuses, changing nothing and saying why, when the
//     offer is now another version, the comparison was not complete, the person's copy changed since Compare, or the
//     server no longer has that version live (it is downloaded again with the same version id, and its sha256 must be the
//     one compared). A changed copy needs a separate confirmation and goes to backups exactly as it is. Right before the
//     rename or save, the version's status is checked (D12 rule 2, in libinstall.js and libglobalprompts.js).
//   Keep mine: hides this offer for this version, in this window only. Nothing is written.
//   Restore previous: the newest backup of the item. An unchanged Library backup is checked first (D12 rule 2: pulled or
//     unchecked refuses); the person's own work or a changed copy can always be restored, with the pull warning when its
//     version is known to be pulled (D3). If the copy in place now was changed, it needs a separate confirmation.
//   Originals: each version that is added or updated is kept as its exact envelope in
//     <Claude folder>/tab-board/library/originals/<sha256>.json (C13: never in a skills or commands folder), checked
//     against its sha256 every time it is read. It is only ever read to compare. Never cleaned up automatically
//     (assumption: one small file per version added; the item size limit keeps each under 1 MB).
// Shape: every step is a module-level function taking one context x = { d, st, originals, say } that createUpdates (at
// the end) makes, so each function stays small (CLAUDE.md: 100 lines at most).
// Failure: every refusal leaves the person's files as they were and says why under the item. A failed list read keeps
// the last offers and tries again at the next check. Nothing retries by itself. Nothing here runs a file or opens a tab.
const fs = require('fs');
const path = require('path');
const { writeAtomic, sha } = require('./librecord');
const { treeOf } = require('./libinstallstate');
const { compareUpdate, localFiles } = require('./libcompare');
const { prepare } = require('./libinstall');

const ITEMS = '/api/board/library/items';
const CHECK_MS = 10 * 60e3, MAX_PAGES = 20;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const central = (ms) => { try { return new Date(ms).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' CT'; } catch { return ''; } };
const bidOf = (b) => sha(b.path || JSON.stringify([b.at, b.versionId, sha(String(b.text))])).slice(0, 16);
const safe = (fn, fallback) => { try { return fn(); } catch { return fallback; } };

/** Pure. The offer for one installed item ({ versionId, versionNumber }), given its live row and the installed version's status. */
function offerFor(inst, live, installedStatus) {
  if (!inst || !inst.versionId || !live || !ID.test(String(live.versionId))) return null;
  const v = String(live.versionId).toLowerCase();
  if (v === String(inst.versionId).toLowerCase()) return null;
  const a = inst.versionNumber, b = live.versionNumber;
  if (Number.isInteger(a) && Number.isInteger(b) && b > a) return { versionId: v, versionNumber: b, older: false, pulled: false };
  // Older, the same number, or a number that is not known: only when the version here was pulled.
  return installedStatus === 'pulled' ? { versionId: v, versionNumber: Number.isInteger(b) ? b : null, older: true, pulled: true } : null;
}

/**
 * The offer for one item now: the update check's, or (LB4.4) the replacement for a pulled copy in place, which the pull
 * warning learned from the status route (only a version the server says this person may see now). Never a version id
 * from the page.
 */
function offerOf({ d, st }, itemId) {
  const o = st.offers.get(itemId);
  if (o) return o;
  const r = d.replacements ? safe(() => d.replacements(), new Map()).get(itemId) : null;
  return r && ID.test(String(r.versionId)) ? { versionId: String(r.versionId).toLowerCase(), versionNumber: Number.isInteger(r.versionNumber) ? r.versionNumber : null, older: true, pulled: true } : null;
}

/** The originals store: each added version's exact envelope, read back only when its sha256 still matches. */
function createOriginals(claudeDir, io = fs) {
  const dir = path.join(claudeDir, 'tab-board', 'library', 'originals');
  const file = (s) => path.join(dir, s + '.json');
  const linked = () => ['tab-board', path.join('tab-board', 'library'), path.join('tab-board', 'library', 'originals')]
    .some((p) => { try { return io.lstatSync(path.join(claudeDir, p)).isSymbolicLink(); } catch { return false; } });
  return {
    save(dl) {
      if (!/^[0-9a-f]{64}$/.test(String(dl.sha256)) || sha(dl.envelope) !== dl.sha256 || linked()) return;
      try { if (io.lstatSync(file(dl.sha256)).isFile()) return; } catch { /* not kept yet */ }
      try { writeAtomic(file(dl.sha256), { envelope: dl.envelope }, io); } catch (e) { console.error('[tab-board] library original not kept', e && e.code); }
    },
    get(s) {
      if (!/^[0-9a-f]{64}$/.test(String(s)) || linked()) return null;
      try { const j = JSON.parse(io.readFileSync(file(s), 'utf8')); return j && typeof j.envelope === 'string' && sha(j.envelope) === s ? j.envelope : null; } catch { return null; }
    },
  };
}

/** Every item from Global on this computer that holds a version now: skills and prompts. */
function installedNow(records, gp) {
  const skills = Object.values(records.load().items).filter((r) => r.folder && r.versionId)
    .map((r) => ({ itemId: r.itemId, type: 'skill', name: path.basename(r.folder), versionId: r.versionId, versionNumber: r.versionNumber ?? null }));
  const ps = gp ? gp.list().filter((e) => e.versionId).map((e) => ({ itemId: e.itemId, type: 'prompt', name: e.name, versionId: e.versionId, versionNumber: e.versionNumber ?? null })) : [];
  return [...skills, ...ps];
}

/** The files of a version, as they would be on this computer under the local name (Use a different name keeps it). */
function filesOf(envelope, type, name) {
  const env = JSON.parse(envelope);
  if (type === 'prompt') return { 'prompt.md': String((env.files.find((f) => f.path === 'prompt.md') || {}).text || '') };
  const files = name === env.name ? env.files : prepare({ envelope, sha256: sha(envelope), name }).files;
  return Object.fromEntries(files.map((f) => [f.path, String(f.text)]));
}

/** Reads Global's list for the items here and works out each offer (see the header). */
async function check({ d, st }) {
  const mine = installedNow(d.records, d.gp);
  if (!mine.length) { st.offers = new Map(); return; }
  const want = new Set(mine.map((i) => i.itemId)), live = new Map();
  for (let page = 1; page <= MAX_PAGES; page++) {
    const r = await d.ent.get(`${ITEMS}?page=${page}`);
    if (!r || !Array.isArray(r.items) || !Number.isInteger(r.pages)) throw Object.assign(new Error('Global sent a list the board could not read'), { errorClass: 'BadAnswer' });
    for (const x of r.items) if (x && typeof x.id === 'string' && want.has(x.id.toLowerCase())) live.set(x.id.toLowerCase(), { versionId: x.versionId, versionNumber: x.versionNumber });
    if (live.size === want.size || page >= r.pages) break;
  }
  const ask = mine.filter((i) => live.has(i.itemId) && !offerFor(i, live.get(i.itemId), 'not_pulled') && String(live.get(i.itemId).versionId).toLowerCase() !== i.versionId).map((i) => i.versionId);
  const status = ask.length ? await d.statusMany(ask) : {};
  const offers = new Map();
  for (const i of mine) { const o = offerFor(i, live.get(i.itemId), status[i.versionId]); if (o) offers.set(i.itemId, { ...o, type: i.type, name: i.name, from: i.versionId }); }
  st.offers = offers;
  for (const [id, c] of st.cmp) { const o = offerOf({ d, st }, id); if (!o || o.versionId !== c.versionId) st.cmp.delete(id); } // a compare of a version no longer offered
}

/** What is on this computer for one item now: its kind, files, a signature of exactly what is there, and its base. */
function localOf({ d, originals }, itemId) {
  const rec = d.records.load().items[itemId];
  if (rec && rec.folder) {
    const t = treeOf(d.io || fs, rec.folder);
    if (!t.ok && t.why === 'ENOENT') return null;
    const base = rec.approvedSha ? originals.get(rec.approvedSha) : null, name = path.basename(rec.folder);
    return { type: 'skill', name, kind: d.installer.kindOf(rec.folder, rec), files: localFiles(rec.folder, d.io || fs), sig: sha(JSON.stringify(t)),
      base: base ? filesOf(base, 'skill', name) : null };
  }
  const e = d.gp && d.gp.list().find((x) => x.itemId === itemId);
  if (!e) return null;
  const base = e.approvedSha ? originals.get(e.approvedSha) : null;
  return { type: 'prompt', name: e.name, kind: d.gp.edited(e) ? 'edited' : 'exact', files: { 'prompt.md': e.text }, sig: sha(e.text), base: base ? filesOf(base, 'prompt') : null };
}

async function compare(x, itemId) {
  const { d, st, say } = x, o = offerOf(x, itemId);
  if (!o) return say(itemId, '', 'There is no other version to compare now. Nothing was changed.'); // a button from an older page
  say(itemId, 'Comparing...');
  let dl;
  try { dl = await d.download(itemId, o.versionId); } catch (e) { st.nextCheck = 0; return say(itemId, '', e.message); }
  const local = localOf(x, itemId);
  if (!local) return say(itemId, '', 'Your copy is not on this computer any more, so there is nothing to compare. Nothing was changed.');
  const result = await compareUpdate({ local, theirs: filesOf(dl.envelope, local.type, local.name), base: local.kind === 'exact' ? null : local.base });
  st.cmp.set(itemId, { versionId: o.versionId, sha256: dl.sha256, sig: local.sig, kind: local.kind, result });
  say(itemId, '');
}

/** Every check Update makes before it changes anything. Returns { local, cm, o } or a reason (string). */
function readyFor(x, itemId, versionId) {
  const { st } = x, o = offerOf(x, itemId), cm = st.cmp.get(itemId);
  if (!cm || cm.versionId !== versionId) return 'Press Compare first: Update shows every change before it can be pressed.';
  if (!o || o.versionId !== versionId) { st.cmp.delete(itemId); return 'A different version is offered now. Nothing was changed. Compare again.'; }
  if (!cm.result.complete) return 'Some of your files could not be compared, so Update is off. Nothing was changed.';
  const local = localOf(x, itemId);
  if (!local) return 'Your copy is not on this computer any more, so there is nothing to update. Nothing was changed.';
  if (local.sig !== cm.sig) { st.cmp.delete(itemId); return 'Your copy changed after you compared. Nothing was changed. Compare again.'; }
  return { local, cm, o };
}

async function update(x, itemId, versionId) {
  const { d, st, say, originals } = x, r = readyFor(x, itemId, versionId);
  if (typeof r === 'string') return say(itemId, '', r);
  const { local, cm, o } = r;
  if (local.kind !== 'exact' && !(await d.ui.confirm(`You changed "${local.name}". Update it anyway?\n\nYour changed copy is moved to backups exactly as it is. Nothing is deleted, and nothing is combined.`, 'Update anyway'))) return;
  let dl;
  try { dl = await d.download(itemId, versionId); } catch (e) { st.cmp.delete(itemId); st.nextCheck = 0; return say(itemId, '', 'Not updated: ' + e.message); }
  if (dl.sha256 !== cm.sha256) { st.cmp.delete(itemId); return say(itemId, '', 'That version changed while you were comparing, so nothing was changed. Compare again.'); }
  const acct = await d.account(), input = { itemId, versionId, versionNumber: dl.versionNumber, sha256: dl.sha256, envelope: dl.envelope, account: acct, name: local.name };
  const out = local.type === 'skill' ? await d.installer.update(input, local.kind === 'exact' ? [] : [local.kind]) : await d.gp.update({ ...input, allowEdited: local.kind !== 'exact' });
  originals.save(dl);
  st.offers.delete(itemId); st.cmp.delete(itemId); d.report();
  say(itemId, out.already ? 'It already had this version. Nothing changed.' : `Updated to ${o.versionNumber ? 'version ' + o.versionNumber : 'the version in Global'}.`
    + (out.backup ? ' The copy that was there is in backups: ' + out.backup : local.type === 'prompt' ? ' The text that was there is kept as its earlier version.' : ''));
}

/** The newest backup of one item, with what it holds now: { bid, kind, versionId, versionNumber, at, path?, name }. */
function newestBackup({ d }, itemId) {
  const rec = d.records.load().items[itemId];
  if (rec && rec.backups && rec.backups.length) {
    const b = [...rec.backups].sort((p, q) => q.at - p.at)[0];
    return { bid: bidOf(b), type: 'skill', kind: d.installer.backupKind(b), versionId: b.versionId, versionNumber: b.versionNumber ?? null, at: b.at, path: b.path, name: rec.name };
  }
  const e = d.gp && d.gp.all().find((p) => p.itemId === itemId);
  if (!e || !e.backups.length) return null;
  const b = [...e.backups].sort((p, q) => q.at - p.at)[0];
  return { bid: bidOf(b), type: 'prompt', kind: d.gp.keptKind(b), versionId: b.versionId, versionNumber: b.versionNumber ?? null, at: b.at, name: e.name };
}

async function restore(x, itemId, bid) {
  const { d, st, say } = x, b = newestBackup(x, itemId);
  if (!b || b.bid !== bid) return say(itemId, 'That copy is already back, or another one is newer now. Nothing was changed.');
  await d.deviceOf(); // the status check right before the rename needs this window's device id (D11)
  let warn = '';
  if (b.kind !== 'exact' && b.versionId) { try { if ((await d.statusMany([b.versionId]))[b.versionId] === 'pulled') warn = '\n\nThe version it came from was pulled from Global.'; } catch { /* the warning is shown only when the pull is known */ } }
  if (!(await d.ui.confirm(`Restore the copy of "${b.name}" from ${central(b.at)}?\n\nThe one there now, if any, is moved to backups. Nothing is deleted.${warn}`, 'Restore'))) return;
  const now = localOf(x, itemId), changed = now && now.kind !== 'exact';
  if (changed && !(await d.ui.confirm(`You changed "${now.name}". Restore the earlier copy anyway?\n\nYour changed copy is moved to backups exactly as it is.`, 'Restore anyway'))) return;
  const acct = await d.account();
  const out = b.type === 'skill' ? await d.installer.restore({ itemId, backup: b.path, account: acct }, changed ? [now.kind] : [])
    : await d.gp.restore(itemId, { match: (k) => bidOf(k) === bid, allowEdited: !!changed, account: acct });
  st.cmp.delete(itemId); st.nextCheck = 0; d.report();
  say(itemId, out.already ? 'That copy is already back. Nothing changed.' : 'Restored the copy from ' + central(b.at) + '.' + (out.backup ? ' The one that was there is in backups: ' + out.backup : '') + (warn ? ' The version it came from was pulled from Global.' : ''));
}

/** One message from the page, about one item from Global. A refusal is shown under that item. */
async function handle(x, m, itemId) {
  const { d, st, say } = x;
  if (st.busy || !ID.test(String(itemId))) return;
  st.busy = true; d.onChange();
  try {
    if (m.type === 'lupcompare') await compare(x, itemId);
    else if (m.type === 'lupdo' && typeof m.versionId === 'string') await update(x, itemId, m.versionId.toLowerCase());
    else if (m.type === 'lupkeep' && offerOf(x, itemId)) { st.kept.set(itemId, offerOf(x, itemId).versionId); st.cmp.delete(itemId); say(itemId, 'Kept yours. Nothing changed.'); }
    else if (m.type === 'luprestore' && typeof m.bid === 'string') await restore(x, itemId, m.bid);
    else if (m.type === 'lupclose') { st.cmp.delete(itemId); st.msg.delete(itemId); }
  } catch (e) {
    if (e && e.why === 'pulled' && m.type === 'lupdo') { st.cmp.delete(itemId); st.nextCheck = 0; return say(itemId, '', 'That version was pulled from Global while you were comparing, so nothing was changed.'); }
    say(itemId, '', (e && e.why ? e.message : 'It could not finish (' + String((e && (e.code || e.name)) || 'error').slice(0, 30) + ').') + ' Your files are as they were.');
  } finally { st.busy = false; d.onChange(); }
}

/** The page's model: per item id, the offer (unless kept), the comparison shown, the newest backup and what happened. */
function view(x) {
  const { d, st } = x, items = {}, ids = new Set([...st.offers.keys(), ...st.msg.keys(), ...(d.replacements ? safe(() => d.replacements(), new Map()).keys() : [])]);
  for (const r of Object.values(safe(() => d.records.load().items, {}))) if (r.backups && r.backups.length) ids.add(r.itemId);
  for (const e of d.gp ? safe(() => d.gp.all(), []) : []) if (e.backups.length) ids.add(e.itemId);
  for (const id of ids) {
    const o = offerOf(x, id), cm = st.cmp.get(id), b = safe(() => newestBackup(x, id), null), msg = st.msg.get(id) || { notice: '', problem: '' };
    items[id] = { offer: o && st.kept.get(id) !== o.versionId ? { versionId: o.versionId, versionNumber: o.versionNumber, older: o.older, pulled: o.pulled } : null,
      compare: cm ? { versionId: cm.versionId, changed: cm.kind !== 'exact', ...cm.result } : null,
      restore: b ? { bid: b.bid, label: `${b.kind === 'exact' ? (b.versionNumber ? 'version ' + b.versionNumber : 'a Library version') : b.kind === 'edited' ? 'your changed copy' : 'your own work'}, kept ${central(b.at)}` } : null, ...msg };
  }
  return { busy: st.busy, error: st.error, items };
}

/**
 * d: { ent, records, installer, gp, statusMany(ids), download(itemId, versionId), deviceOf(), account(), report(), ui,
 * claudeDir, onChange(), now(), io?, replacements()? (LB4.4: item id -> the pull warning's replacement) } from libadd.js.
 */
function createUpdates(d) {
  const st = { offers: new Map(), cmp: new Map(), kept: new Map(), msg: new Map(), busy: false, nextCheck: 0, error: '' };
  const x = { d, st, originals: createOriginals(d.claudeDir, d.io || fs), say: (id, notice, problem = '') => { st.msg.set(id, { notice, problem }); d.onChange(); } };
  return {
    view: () => view(x), handle: (m, itemId) => handle(x, m, itemId), originals: x.originals, offerFor,
    /** At most every 10 minutes, or sooner after a change. Never throws. */
    async tick(force = false) {
      if (st.busy || (!force && d.now() < st.nextCheck)) return;
      st.nextCheck = d.now() + CHECK_MS;
      try { await check(x); st.error = ''; } catch (e) {
        if (e && e.serverClass === 'LibraryClosed') { st.offers = new Map(); st.cmp = new Map(); }
        st.error = 'Updates could not be checked just now. The board tries again in 10 minutes.';
        console.error('[tab-board] library update check failed', e && (e.serverClass || e.errorClass || e.name));
      }
      d.onChange();
    },
    /** After an Add, Update, Restore or Remove: check again at the next tick. */
    soon() { st.nextCheck = 0; },
  };
}

module.exports = { createUpdates, createOriginals, offerFor, installedNow, filesOf, bidOf, readyFor, CHECK_MS, MAX_PAGES };
