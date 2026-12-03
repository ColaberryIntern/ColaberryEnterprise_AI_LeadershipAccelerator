'use strict';
// Sharing from the Library page (LB3.1, CC-20261201-hn2n): the share form, the preview and check, Send for approval,
// and "My shares". libshareprep.js makes the share copy, its envelope and hash; this file reads, keeps state and sends.
//
// Steps: Share opens a form (filled in from the item); Preview reads the item's files again, makes the separate share
// copy, runs the safety check (libcheck.js) and shows every file, every change, the exact envelope and its sha256; Send
// for approval reads the files once more, and sends only when the hash is still the one shown. If it differs, nothing is
// sent and the new preview is shown to check again.
//   Nothing about an item leaves this computer before Send for approval. The only reads before that are the person's
//   own Library standing (/library/me) and their own shares (/library/shares/mine), which carry nothing about the item.
//   A blocked share is never sent, and its preview never carries file or envelope text to the page, so a secret that
//   was found is not shown again. Findings name a file, a line and a rule only.
// Idempotency: before a send, its key and hash are saved in <Claude folder>/tab-board/library/shares-pending.json
// (outside every skills and commands folder, C13; written to a new file and renamed). The entry is removed once the
// answer is known. After a timeout, no connection, or a reload, the board looks in My shares for it. It sends again
// only when the person presses Try again, and then with the SAME key, so the server answers with the first share. A
// share prepared again with the same content (same hash) reuses a pending key, so a reload cannot make two shares.
// 1.45.0: the record also keeps what the person typed into the hash (`retry`: the name and form fields; never file text,
// which is read again). After a reload, the "Unfinished send" card's Try again rebuilds the share from the item's
// current files and that text, and sends it with the same key ONLY when the rebuilt hash equals the saved one. A record
// from 1.44.0 or earlier has no `retry`, so its card offers no Try again and says how to send it with the same key.
// Failure: every Enterprise error shows its own message (libshareprep.errorText). Only a 401 signs the person out
// (enterprise.js, C10). Library reads are one 10-second try; a failed read keeps the last good list and says why.
// Drafts live in memory only: closing VS Code loses a form that was not sent, by design.
// Known limit: two VS Code windows share the pending file; each re-reads it before every change, but two windows
// sending at the same moment could each write their own entry over the other's. A lost entry only loses the look-up
// after a reload; the server's key still prevents a duplicate for a Try again from the window that sent it.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { checkShare } = require('./libcheck');
const prep = require('./libshareprep');

const READ_EVERY_MS = 120e3, RETRY_READ_MS = 60e3, MINE = '/api/board/library/shares/mine', ME = '/api/board/library/me';
const NOT_ARRIVED = 'It has not arrived. Try again sends it once, with the same key, so it cannot be shared twice.';
const NOT_ARRIVED_NO_RETRY = 'It has not arrived. To send it, share it again with the same content: the board then uses the same key, so it cannot be shared twice.';
/** A pending record's saved typed text, when it is well formed: { nameFixed, name, fields } or null. */
const retryOf = (p) => {
  const r = p && p.retry;
  return r && typeof r.name === 'string' && typeof r.nameFixed === 'boolean' && r.fields && typeof r.fields === 'object' && !Array.isArray(r.fields) ? r : null;
};

/** The pending-send file: [{ key, sha256, type, name, itemKey, itemId, at }]. Read again before every change. */
function pendingStore(home) {
  const dir = path.join(home, 'tab-board', 'library'), file = path.join(dir, 'shares-pending.json');
  const list = () => {
    try { const d = JSON.parse(fs.readFileSync(file, 'utf8')); return Array.isArray(d.pending) ? d.pending.filter((p) => p && /^[A-Za-z0-9._:-]{8,64}$/.test(p.key)) : []; } catch (e) {
      if (e.code !== 'ENOENT') console.error('[tab-board] shares-pending.json unreadable', e.code || e.name);
      return [];
    }
  };
  const write = (all) => {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${file}.${crypto.randomBytes(6).toString('hex')}.tmp`, fd = fs.openSync(tmp, 'w');
    try { fs.writeSync(fd, JSON.stringify({ v: 1, pending: all })); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, file);
  };
  return {
    file, list,
    add(p) { write([...list().filter((x) => x.key !== p.key), p]); },
    remove(key) { const all = list(); if (all.some((x) => x.key === key)) write(all.filter((x) => x.key !== key)); },
  };
}

/** Reads one item and makes its share copy: { copy } or { stop }. Nothing is sent. */
async function shareCopy(one, readFiles) {
  const why = prep.cannotShare(one);
  if (why) return { stop: why };
  let files = null;
  if (one.source !== 'saved') try { files = await readFiles(one); } catch (e) { return { stop: 'Its files could not be read (' + String((e && (e.code || e.name)) || 'error').slice(0, 40) + ').' }; }
  const copy = prep.prepareCopy(one, files);
  return copy.stop ? { stop: copy.stop } : { copy };
}

/**
 * ent: the Enterprise client. items(): the Library's current items (with text for saved prompts). readFiles(item): its
 * files as libread.readFiles returns them. ui: { confirm(text, yes), warn(text) }.
 */
function createShares({ home, ent, items, readFiles, onChange = () => {}, ui, now = Date.now, newKey = () => crypto.randomBytes(16).toString('hex'), store = pendingStore(home) }) {
  // One state object, shared with the sender below. looked: pending key -> { state: 'looking' | 'notfound' | 'error', message }.
  const st = { signedIn: false, me: null, mine: null, readError: '', nextRead: 0, reading: null, draft: null, busy: false, looked: new Map() };
  const find = (key) => items().find((i) => i.key === key);
  const canUse = () => !!(st.signedIn && st.me && st.me.canUse);
  const signedOut = (e) => { if (e && e.errorClass === 'AuthError') { st.signedIn = false; st.me = null; st.mine = null; } };

  function read(force) {
    if (st.reading) return st.reading;
    if (!force && now() < st.nextRead) return Promise.resolve();
    st.reading = (async () => {
      try {
        st.signedIn = await ent.signedIn();
        if (!st.signedIn) { Object.assign(st, { me: null, mine: null, readError: '' }); return; }
        st.me = await ent.get(ME);
        st.mine = st.me && st.me.canUse ? ((await ent.get(MINE)) || {}).shares || [] : null;
        st.readError = ''; st.nextRead = now() + READ_EVERY_MS;
        if (st.mine) for (const p of store.list()) settle(p); // after a reload: is each unfinished send in My shares?
      } catch (e) { signedOut(e); st.readError = prep.errorText(e); st.nextRead = now() + RETRY_READ_MS; } finally { st.reading = null; onChange(); }
    })();
    return st.reading;
  }

  /** A pending send against the My shares list just read: found means its answer is known. */
  function settle(p) {
    const got = prep.findSent(st.mine, p);
    if (!got) { st.looked.set(p.key, { state: 'notfound', message: retryOf(p) ? NOT_ARRIVED : NOT_ARRIVED_NO_RETRY }); return; }
    store.remove(p.key); st.looked.delete(p.key);
    if (st.draft && st.draft.sendKey === p.key) Object.assign(st.draft, { step: 'sent', status: got.status, message: '' });
  }

  async function lookUp(key) {
    const p = store.list().find((x) => x.key === key);
    if (!p) return;
    st.looked.set(key, { state: 'looking', message: 'Looking in My shares...' }); onChange();
    try { st.mine = ((await ent.get(MINE)) || {}).shares || []; settle(p); } catch (e) {
      signedOut(e); st.looked.set(key, { state: 'error', message: 'It could not be looked up: ' + prep.errorText(e) });
    }
    onChange();
  }

  const copyOf = (itemKey) => shareCopy(find(itemKey), readFiles);

  /** The share as it would be sent now, with its check, envelope and hash. */
  async function build(d) {
    const got = await copyOf(d.itemKey);
    if (got.stop) return { stop: got.stop };
    const c = got.copy, share = { type: c.type, name: d.nameFixed ? c.name : String(d.name).trim(), fields: prep.formFields(c.type, d.fields).fields, files: c.files };
    const check = checkShare(share), envelope = prep.buildEnvelope(share);
    return { share, check, envelope, sha256: prep.sha256Hex(envelope), changes: c.changes };
  }

  async function open(itemKey, extra = {}) {
    if (!canUse() || st.busy) return;
    const one = find(itemKey), why = prep.cannotShare(one);
    if (why) return ui.warn('This cannot be shared: ' + why);
    const got = await copyOf(itemKey), type = prep.shareType(one);
    st.draft = { id: crypto.randomBytes(8).toString('hex'), itemKey, type, title: one.name, nameFixed: type === 'skill', name: got.copy ? got.copy.name : one.name,
      fields: { description: (got.copy && got.copy.description) || one.description || '' }, step: got.stop ? 'stopped' : 'form', message: got.stop || '', error: '', ...extra };
    onChange();
  }

  async function preview(m) {
    const draft = st.draft;
    if (!draft || m.key !== draft.id || st.busy || !['form', 'preview'].includes(draft.step)) return;
    const fields = {};
    for (const k of Object.keys(prep.LABELS)) if (typeof (m.fields || {})[k] === 'string') fields[k] = m.fields[k];
    Object.assign(draft, { fields, error: '', message: '', serverFindings: null });
    if (!draft.nameFixed) draft.name = typeof m.name === 'string' ? m.name : draft.name;
    const missing = prep.formFields(draft.type, fields).missing;
    if (!draft.nameFixed && !String(draft.name).trim()) missing.unshift('Name');
    if (missing.length) { Object.assign(draft, { error: 'Fill in: ' + missing.join(', ') + '.', step: 'form' }); return onChange(); }
    st.busy = true;
    try { const b = await build(draft); Object.assign(draft, b.stop ? { step: 'stopped', message: b.stop } : { step: 'preview', built: b }); } finally { st.busy = false; onChange(); }
  }

  const sender = createSender(st, { ent, store, ui, items, now, newKey, onChange, build, lookUp, read, open, signedOut });
  return {
    read, canUse,
    /** LB3.3: the person's Library standing for Global, from memory (no file read): known = /library/me has answered. */
    // LB4.4: approver = the server says this person is the Library approver now (M0 Q3 = B). It only shows the Pull form;
    // the server decides every pull again.
    standing: () => ({ signedIn: st.signedIn, known: !!st.me, open: canUse(), error: st.readError, approver: !!(canUse() && st.me.role === 'libraryApprover') }),
    /** '' when an item may be shared, the reason when it cannot, or null when sharing is not open to this person. */
    shareable: (item) => (canUse() ? prep.cannotShare(item) : null),
    view: () => viewOf({ ...st, pending: store.list() }),
    async handle(m) {
      const t = m.type, str = (x) => typeof x === 'string', d = st.draft;
      if (t === 'lshare' && str(m.key)) await open(m.key);
      else if (t === 'lsprev') await preview(m);
      else if (t === 'lsedit' && d && m.key === d.id && ['preview', 'stopped'].includes(d.step) && !st.busy) { Object.assign(d, { step: 'form', message: '' }); onChange(); }
      else if (t === 'lscancel' && d && m.key === d.id && d.step !== 'sending') { st.draft = null; onChange(); }
      else if (t === 'lslook' && str(m.key)) await lookUp(m.key);
      else if (t === 'lsmine') await read(true);
      else await sender.handle(m);
    },
  };
}

/** Send for approval, Try again, Take back, Fix and resend, Forget: everything that writes, on createShares' state. */
function createSender(st, { ent, store, ui, items, now, newKey, onChange, build, lookUp, read, open, signedOut }) {
  /** Read again, compare with what was shown, save the key, then one POST. */
  async function send(m) {
    const d = st.draft;
    if (!d || m.key !== d.id || st.busy || d.step !== 'preview' || !d.built || d.built.check.blocked || m.sha256 !== d.built.sha256) return;
    st.busy = true; Object.assign(d, { step: 'sending', message: '' }); onChange();
    try {
      const b = await build(d);
      if (b.stop) return Object.assign(d, { step: 'stopped', message: b.stop });
      if (b.sha256 !== d.built.sha256 || b.check.blocked) {
        return Object.assign(d, { step: 'preview', built: b, message: 'Something changed after the preview, so nothing was sent. Check the preview again, then send.' });
      }
      const reuse = store.list().find((p) => p.itemKey === d.itemKey && p.sha256 === b.sha256), retry = { nameFixed: !!d.nameFixed, name: String(d.name), fields: { ...d.fields } };
      const p = reuse ? { ...reuse, retry } : { key: newKey(), sha256: b.sha256, type: b.share.type, name: b.share.name, itemKey: d.itemKey, itemId: d.itemId || null, at: now(), retry };
      try { store.add(p); } catch (e) { return Object.assign(d, { step: 'preview', message: 'Nothing was sent: the board could not save its record of this send (' + (e.code || e.name) + ').' }); }
      d.sendKey = p.key;
      await post(d, p, b);
    } finally { st.busy = false; onChange(); }
  }

  async function post(d, p, b) {
    try {
      const out = await ent.post('/api/board/library/shares', { idempotencyKey: p.key, ...(p.itemId ? { itemId: p.itemId } : {}), share: b.share, boardCheck: b.check });
      store.remove(p.key); st.looked.delete(p.key);
      Object.assign(d, { step: 'sent', status: out && out.status, replayed: !!(out && out.replayed) });
      if (st.me && out && Number.isFinite(out.sharesToday)) st.me = { ...st.me, sharesToday: out.sharesToday };
      read(true).catch((e) => console.error('[tab-board] library shares read failed', e && e.name));
    } catch (e) {
      signedOut(e);
      if (prep.outcomeKnown(e)) {
        store.remove(p.key); st.looked.delete(p.key);
        return Object.assign(d, { step: 'preview', message: prep.errorText(e), serverFindings: (e.detail && e.detail.findings) || null });
      }
      Object.assign(d, { step: 'unknown', message: prep.errorText(e) + ' It may or may not have arrived. Looking in My shares...' });
      onChange();
      await lookUp(p.key);
      if (d.step === 'unknown') d.message = prep.errorText(e) + ' ' + ((st.looked.get(p.key) || {}).message || '');
    }
  }

  /** Try again after an unknown answer: the same key, and only if the content still has the hash that was sent. */
  async function retry(m) {
    const d = st.draft;
    if (!d || m.key !== d.id || st.busy || d.step !== 'unknown') return;
    const p = store.list().find((x) => x.key === d.sendKey);
    if (!p) { Object.assign(d, { step: 'preview', message: 'Its answer is already known. See My shares.' }); return onChange(); }
    st.busy = true; d.step = 'sending'; onChange();
    try {
      const b = await build(d);
      if (b.stop || b.sha256 !== p.sha256) return Object.assign(d, { step: 'unknown', message: 'The item changed since it was sent, so it was not sent again. Look it up in My shares first.' });
      await post(d, p, b);
    } finally { st.busy = false; onChange(); }
  }

  async function withdraw(id) {
    const s = (st.mine || []).find((x) => x.id === id && x.status === 'submitted');
    if (!s || !(await ui.confirm(`Take back "${s.name}"? It leaves the approval queue.`, 'Take back'))) return;
    try { await ent.post(`/api/board/library/shares/${s.id}/withdraw`, {}); } catch (e) { signedOut(e); ui.warn('Not taken back: ' + prep.errorText(e)); }
    await read(true);
  }

  /** Fix and resend a share that was sent back: the same local item, as a new version of the same Library item (C5). */
  async function fix(id) {
    const s = (st.mine || []).find((x) => x.id === id && x.status === 'sent_back');
    if (!s) return;
    const one = items().find((i) => prep.shareType(i) === s.type && (i.type === 'skill' ? [i.fillName, 'team-' + i.fillName].includes(s.name) : String(i.name).trim() === s.name));
    if (!one) return ui.warn(`"${s.name}" was not found on this computer, so it cannot be fixed here.`);
    await open(one.key, { itemId: s.itemId, fixing: { name: s.name, reason: s.reason || '' } });
  }

  async function forget(key) {
    const p = store.list().find((x) => x.key === key);
    if (!p || !(await ui.confirm(`Forget the unfinished send of "${p.name}"? If it did arrive, it still shows in My shares.`, 'Forget'))) return;
    store.remove(key); st.looked.delete(key); onChange();
  }

  const again = createPendingRetry(st, { store, build, post, onChange, ui });
  return {
    async handle(m) {
      const t = m.type, str = (x) => typeof x === 'string';
      if (t === 'lssend' && str(m.sha256)) await send(m);
      else if (t === 'lsretry' && str(m.key) && !(st.draft && m.key === st.draft.id)) await again(m.key); // an Unfinished send card
      else if (t === 'lsretry') await retry(m);
      else if (t === 'lsforget' && str(m.key)) await forget(m.key);
      else if (t === 'lswithdraw' && str(m.id)) await withdraw(m.id);
      else if (t === 'lsfix' && str(m.id)) await fix(m.id);
    },
  };
}

/**
 * Try again from an "Unfinished send" card (after a reload, or once its form was closed; 1.45.0). The share is rebuilt
 * from the item's files as they are now and the typed text kept in the record, and sent with the record's key only when
 * the rebuilt hash is the one saved and the check does not block it. One at a time (st.busy); a send whose form is still
 * on screen uses that form's own Try again. Failure: the outcome is shown on the card (or, for a refusal, in a warning).
 */
function createPendingRetry(st, { store, build, post, onChange, ui }) {
  return async function again(key) {
    const p = store.list().find((x) => x.key === key), r = retryOf(p);
    if (!p || !r || st.busy || (st.draft && st.draft.sendKey === key)) return;
    st.busy = true; st.looked.set(key, { state: 'looking', message: 'Sending it again, with the same key...' }); onChange();
    try {
      const b = await build({ itemKey: p.itemKey, nameFixed: r.nameFixed, name: r.name, fields: r.fields });
      if (b.stop || b.sha256 !== p.sha256) return st.looked.set(key, { state: 'changed', message: 'It changed since it was sent, so it was not sent again. Look it up first; if it has not arrived, share it again.' });
      if (b.check.blocked) return st.looked.set(key, { state: 'changed', message: 'The safety check now blocks it, so it was not sent again.' });
      const d = {}; // this record's outcome: no form is on screen for it
      await post(d, p, b);
      if (d.step === 'preview') ui.warn(`"${p.name}" was not sent: ${d.message}`);
    } finally { st.busy = false; onChange(); }
  };
}

/** What the page gets. A blocked share's preview carries findings only: no file text and no envelope. */
function viewOf({ signedIn, me, mine, readError, draft, busy, pending, looked }) {
  // The typed fields go back to the page only on the form step: a preview (blocked or not) never carries them again.
  const d = draft && { id: draft.id, title: draft.title, type: draft.type, name: draft.step === 'form' || draft.nameFixed ? draft.name : '', nameFixed: draft.nameFixed,
    fields: draft.step === 'form' ? draft.fields : {}, step: draft.step, error: draft.error, message: draft.message, status: draft.status || '', replayed: !!draft.replayed,
    fixing: draft.fixing || null, busy };
  if (d && draft.built && ['preview', 'sending', 'unknown'].includes(draft.step)) {
    const b = draft.built, blocked = b.check.blocked;
    // Two secret rules on one line read the same in words, so the same sentence is shown once.
    const seen = new Set(), findings = [...b.check.findings, ...(draft.serverFindings || [])].map((f) => ({ level: f.level, text: prep.findingText(f) }))
      .filter((f) => !seen.has(f.level + f.text) && seen.add(f.level + f.text));
    Object.assign(d, { blocked, findings, changes: b.changes, sha256: b.sha256, ...(blocked ? {} : { envelope: b.envelope }) });
  }
  return {
    signedIn, open: !!(signedIn && me && me.canUse), error: readError,
    today: me ? { count: me.sharesToday, limit: me.dailyLimit, resetsAt: me.resetsAt } : null,
    mine: mine && mine.map((s) => ({ id: s.id, type: s.type, name: s.name, status: s.status, submittedAt: s.submittedAt, decidedAt: s.decidedAt, reason: s.reason,
      warnings: ((s.check && s.check.findings) || []).filter((f) => f.level === 'warn').length })),
    pending: pending.filter((p) => !draft || draft.sendKey !== p.key).map((p) => ({ key: p.key, name: p.name, type: p.type, at: p.at, canRetry: !!retryOf(p), ...(looked.get(p.key) || { state: '', message: '' }) })),
    draft: d,
  };
}

module.exports = { createShares, pendingStore };
