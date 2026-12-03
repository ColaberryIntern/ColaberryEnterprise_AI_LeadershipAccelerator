'use strict';
// Global on the Library page (LB3.3, CC-20261201-hn2n; execution contract C6b, C8, C10): the team's approved skills and
// prompts, with a type filter, Read and, for a prompt, Copy. Full build only, like the rest of the Library page.
//
//   Who sees it: only a person the server lets use the Library now. That standing comes from libshare.js, which reads
//     /api/board/library/me; the list itself answers 409 LibraryClosed to anyone else (C10), and that also closes Global.
//   List: GET /api/board/library/items?page=N[&type=], 50 a page, only versions approved for this person (C8, inside the
//     server's query). The first page loads when Global is first opened; "Show more" loads the next one. A check
//     (Refresh, or every 2 minutes while Global has been opened) loads every page already shown again and REPLACES the
//     list, so an item that was pulled or hidden disappears. Lists carry names and descriptions, never file content.
//   Read: GET /api/board/library/items/:id, one item, only when Read is pressed. Only the first file's text goes to the
//     page at first; another file's text goes only when the person opens it.
//   Copy (C6b): only for a prompt whose content passes the share safety check (libcheck.js), which includes P1 to P5. A
//     prompt that does not pass shows why, and has no Copy button. The text copied is the one this module holds, never
//     text from the page.
//   Memory only: the list and the open item live in this module and nowhere else (no file, no VS Code state). They are
//     dropped when the person is signed out or loses access, at the next check or the next draw, whichever comes first.
//   Failure (Failure-First): each Library read is one try of 10 seconds (enterprise.js); nothing retries by itself except
//     the next check, at least a minute later. Offline, slow, a 5xx or an answer the board cannot read keeps the last
//     list, with the time it was loaded, and says why; Mine keeps working because it never waits on this module. Only
//     a 401 signs the person out (enterprise.js). 409 LibraryClosed drops everything. 404 on an open item closes it.
//     A changed type filter that cannot load goes back to the previous one, with its list.
// Idempotency: "Show more" names the page it wants, so a double click loads it once. Read of the open item does nothing.
// A Read that finishes after a newer Read, a Close, a type change or a sign-out is dropped.
// LB4.4: each row and the open item carry "used by" (a count of people, never a name). The open item's sha256 stays on
// the host for the approver's Pull (libpull.js reads it through pullTarget()); reload() loads Global again after a pull.
const { checkShare } = require('./libcheck');
const { findingText, LABELS } = require('./libshareprep');

const ITEMS = '/api/board/library/items';
const CHECK_MS = 120e3, RETRY_MS = 60e3;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TYPES = ['all', 'skill', 'prompt'];
const AUDIENCES = ['employees', 'employees_and_interns'];

class BadAnswer extends Error { constructor(what) { super('Enterprise sent ' + what + ' the board could not read'); this.errorClass = 'BadAnswer'; } }
const isStr = (v, max) => typeof v === 'string' && v.length <= max;
const intOrNull = (v) => v === null || (Number.isInteger(v) && v >= 0);
/** approvedAt: null (no date to show), or an ISO time the board can read. Anything else is an answer it cannot read. */
const isDate = (v) => v === null || (isStr(v, 40) && /^\d{4}-\d\d-\d\dT/.test(v) && Number.isFinite(Date.parse(v)));
/**
 * LB4.4 "used by": how many people have the item installed now, a count and never a name (the server counts distinct
 * people; no email reaches the board). Missing (an older server) is null and shows nothing; anything else is unreadable.
 */
const usedByOf = (v) => { if (v === undefined || v === null) return null; if (Number.isInteger(v) && v >= 0) return v; throw new BadAnswer('a count'); };

/** One list row, checked: the fields the page shows and nothing else. */
function listItem(x) {
  if (!x || typeof x !== 'object' || !isStr(x.id, 64) || !ID.test(x.id) || !TYPES.includes(x.type) || x.type === 'all' || !isStr(x.name, 400)
    || !isStr(x.description, 2000) || !isStr(x.versionId, 64) || !intOrNull(x.versionNumber) || !AUDIENCES.includes(x.audience)
    || !(x.author === null || isStr(x.author, 200)) || typeof x.mine !== 'boolean' || !isDate(x.approvedAt)) throw new BadAnswer('a list');
  return { id: x.id.toLowerCase(), type: x.type, name: x.name, description: x.description, versionId: x.versionId, versionNumber: x.versionNumber,
    audience: x.audience, author: x.author, mine: x.mine, approvedAt: x.approvedAt, usedBy: usedByOf(x.usedBy) };
}
/** One page of the list (ItemsOut), checked. */
function listPage(d) {
  if (!d || !Array.isArray(d.items) || d.items.length > 200 || !Number.isInteger(d.total) || d.total < 0 || !Number.isInteger(d.pages) || d.pages < 1) throw new BadAnswer('a list');
  return { items: d.items.map(listItem), total: d.total, pages: d.pages };
}
/** One item (ItemOut), checked: its fields and files are text. */
function readOne(d, id) {
  if (!d || typeof d !== 'object' || String(d.id).toLowerCase() !== id || !TYPES.includes(d.type) || d.type === 'all' || !isStr(d.name, 400)
    || !isStr(d.versionId, 64) || !intOrNull(d.versionNumber) || !(d.author === null || isStr(d.author, 200)) || !isDate(d.approvedAt)
    || !d.fields || typeof d.fields !== 'object' || Array.isArray(d.fields) || !Object.values(d.fields).every((v) => isStr(v, 65536))
    || !Array.isArray(d.files) || d.files.length > 200 || !d.files.every((f) => f && isStr(f.path, 400) && isStr(f.text, 1 << 21))) throw new BadAnswer('an item');
  // LB4.4: the sha256 of the version read is kept on the host only (the Pull names exactly the version the approver read).
  const sha256 = typeof d.sha256 === 'string' && /^[0-9a-f]{64}$/.test(d.sha256) ? d.sha256 : null;
  return { id, type: d.type, name: d.name, versionId: d.versionId, versionNumber: d.versionNumber, author: d.author, approvedAt: d.approvedAt,
    usedBy: usedByOf(d.usedBy), sha256, fields: { ...d.fields }, files: d.files.map((f) => ({ path: f.path, text: f.text })) };
}

/** C6b: Copy only for a prompt that passes the share check (P1 to P5 among it). { ok, reasons }, or null for a skill. */
function copyCheck(item) {
  if (item.type !== 'prompt') return null;
  const r = checkShare({ type: 'prompt', name: item.name, fields: item.fields, files: item.files });
  const reasons = [...new Set(r.findings.filter((f) => f.level === 'block').map(findingText))];
  if (!item.files.some((f) => f.path === 'prompt.md') && !reasons.length) reasons.push('It has no prompt.md.');
  return { ok: !r.blocked && !reasons.length, reasons };
}

/** What a failed read says. Never the server's own text, which the board does not control. */
function readError(e) {
  const cls = e && (e.serverClass || e.errorClass);
  return {
    TimeoutError: 'Enterprise did not answer in 10 seconds.', UpstreamUnavailable: 'Enterprise could not be reached.',
    BadAnswer: 'Enterprise sent an answer the board could not read.', RateLimitError: 'Enterprise asked the board to slow down.',
    LibraryUnavailable: 'The Library is not available just now.', LibraryBusy: 'The Library is busy.', LibraryFailed: 'The Library could not load this just now.',
  }[cls] || 'Global could not be loaded (' + String((e && e.status) || (e && e.errorClass) || 'error').slice(0, 30) + ').';
}

/** The list: checks (which replace it), Show more, and the type filter. Works on createGlobal's state. */
function createLister(st, { ent, failed, onChange, now, read, access }) {
  const serial = (fn) => (st.chain = st.chain.then(fn, fn));
  const pagePath = (page, type) => `${ITEMS}?page=${page}${type === 'all' ? '' : '&type=' + type}`;

  /** After a check: the open item is read again when it left the list or has a new version (so a pulled one closes). */
  async function follow(my) {
    const o = st.open;
    if (!o || my !== st.gen) return;
    const row = st.list.items.find((i) => i.id === o.id);
    if (row && (o.loading || (o.item && row.versionId === o.item.versionId))) return;
    await read(o.id, true);
  }

  /** A check: every page already shown, loaded again, replaces the list. fresh: start again from page 1 (a new filter). */
  function check(fresh = false) {
    if (st.checking && st.checking.gen === st.gen && !fresh) return st.checking.p;
    const my = st.gen, want = fresh || !st.list ? 1 : st.list.loaded, type = st.type;
    const p = serial(async () => {
      if (my !== st.gen) return false;
      const items = [], seen = new Set();
      let total = 0, pages = 1, loaded = 0;
      try {
        for (let n = 1; n <= want; n++) {
          const d = listPage(await ent.get(pagePath(n, type)));
          if (my !== st.gen) return false;
          for (const i of d.items) if (!seen.has(i.id)) { seen.add(i.id); items.push(i); }
          ({ total, pages } = d); loaded = n;
          if (n >= d.pages) break;
        }
        Object.assign(st, { list: { items, total, pages, loaded, at: now() }, error: '', refused: false, nextCheck: now() + CHECK_MS });
        onChange();
        await follow(my);
        return true;
      } catch (e) {
        if (my !== st.gen) return false;
        if (!failed(e)) { st.error = readError(e); st.nextCheck = now() + RETRY_MS; }
        return false;
      } finally { if (st.checking && st.checking.p === p) st.checking = null; onChange(); }
    });
    st.checking = { gen: my, p };
    return p;
  }

  function more(page) {
    return serial(async () => {
      const L = st.list, my = st.gen;
      if (!L || page !== L.loaded + 1 || L.loaded >= L.pages) return; // a double click, or a page that is not next
      try {
        const d = listPage(await ent.get(pagePath(page, st.type)));
        if (my !== st.gen || st.list !== L) return;
        const have = new Set(L.items.map((i) => i.id));
        st.list = { ...L, items: [...L.items, ...d.items.filter((i) => !have.has(i.id))], total: d.total, pages: d.pages, loaded: page };
        st.error = '';
      } catch (e) {
        if (my === st.gen && !failed(e)) st.error = readError(e);
      } finally { onChange(); }
    });
  }

  async function setType(type) {
    if (!TYPES.includes(type) || type === st.type) return;
    const was = { type: st.type, list: st.list };
    st.type = type; st.gen++; st.list = null; st.error = ''; onChange();
    const ok = await check(true);
    if (!ok && st.type === type && !st.list && access() === 'open' && was.list) { // could not load: the previous filter and list come back
      Object.assign(st, { type: was.type, list: was.list }); st.gen++; onChange();
    }
  }
  return { check, more, setType };
}

/** Read, the open item's files and Copy. Works on createGlobal's state. */
function createReader(st, { ent, failed, onChange, ui }) {
  /** Read one item. again: a check found it gone or changed; a 404 then closes it. */
  async function read(id, again = false) {
    const row = st.list && st.list.items.find((i) => i.id === id), was = st.open && st.open.id === id ? st.open : null;
    if (!again && (!row || (was && (was.loading || was.item)))) return;
    const my = ++st.seq, gen = st.gen, name = (row && row.name) || (was && was.name) || 'This item';
    if (!again) { st.open = { id, name, loading: true, item: null, problem: '', showing: new Set() }; st.notice = ''; onChange(); }
    let item;
    try { item = readOne(await ent.get(`${ITEMS}/${id}`), id); } catch (e) {
      if (my !== st.seq || gen !== st.gen || failed(e)) return onChange();
      if (e && (e.serverClass === 'NotFound' || e.status === 404)) {
        st.open = null; st.notice = `"${name}" is no longer in Global. It may have been pulled, or it is no longer shared with you.`;
        if (st.list) st.list = { ...st.list, items: st.list.items.filter((i) => i.id !== id) };
      } else if (!(again && was && was.item)) st.open = { id, name, loading: false, item: null, problem: readError(e) + ' Press Read again to try again.', showing: new Set() };
      return onChange();
    }
    if (my !== st.seq || gen !== st.gen) return;
    const same = was && was.item && was.item.versionId === item.versionId;
    if (again && was && was.item && !same) st.notice = `"${item.name}" has a new version in Global. That version is shown now.`;
    const first = item.files[0];
    st.open = { id, name: item.name, loading: false, item, problem: '', copy: copyCheck(item), showing: same ? was.showing : new Set(first ? [first.path] : []) };
    onChange();
  }

  async function copy(m) {
    const o = st.open;
    if (!o || !o.item || m.id !== o.id || m.versionId !== o.item.versionId || o.item.type !== 'prompt') return;
    const c = copyCheck(o.item); // checked again on the text that will be copied
    if (!c.ok || !ui) return;
    await ui.copy(o.item.files.find((f) => f.path === 'prompt.md').text);
  }

  function view() {
    const o = st.open;
    if (!o) return null;
    const i = o.item;
    return { id: o.id, name: o.name, loading: o.loading, problem: o.problem, ...(i ? {
      type: i.type, author: i.author, approvedAt: i.approvedAt, versionId: i.versionId, versionNumber: i.versionNumber, usedBy: i.usedBy, copy: o.copy,
      fields: Object.entries(i.fields).map(([k, text]) => ({ label: LABELS[k] || k, text })),
      files: i.files.map((f) => ({ path: f.path, size: Buffer.byteLength(f.text), text: o.showing.has(f.path) ? f.text : undefined })),
    } : {}) };
  }
  /** LB4.4: the open item's live version, as read (with its sha256), for the approver's Pull; null if nothing is open. */
  function target() {
    const o = st.open, i = o && o.item;
    return i && i.sha256 ? { id: o.id, name: i.name, versionId: String(i.versionId).toLowerCase(), versionNumber: i.versionNumber, sha256: i.sha256 } : null;
  }
  return { read, copy, view, target };
}

/**
 * ent: the Enterprise client. standing(): { signedIn, known, open, error } from libshare.js. recheck(): asks libshare to
 * read the person's standing again. ui: { copy(text) }.
 */
function createGlobal({ ent, standing, recheck = () => {}, ui, onChange = () => {}, now = Date.now }) {
  const st = { opened: false, type: 'all', list: null, error: '', refused: false, nextCheck: 0, gen: 0, checking: null, chain: Promise.resolve(), open: null, seq: 0, notice: '' };
  /** Drops everything Global holds. */
  function forget() { Object.assign(st, { list: null, open: null, error: '', notice: '' }); st.gen++; st.seq++; }
  function access() {
    const s = standing();
    if (!s.signedIn) return 'signedout';
    if (!s.known) return 'checking';
    return s.open && !st.refused ? 'open' : 'closed';
  }
  const mayAsk = () => { const s = standing(); return !!(s.signedIn && s.known && s.open); };
  /** At every draw and tick: no list in memory unless the person may see it now. */
  function sync() { if (access() !== 'open' && (st.list || st.open)) forget(); }
  /** An error from any Global read: signed out and no access drop everything; anything else keeps what is shown. */
  function failed(e) {
    if (e && e.errorClass === 'AuthError') { forget(); recheck(); return true; }
    if (e && e.serverClass === 'LibraryClosed') { forget(); st.refused = true; st.nextCheck = now() + RETRY_MS; recheck(); return true; }
    return false;
  }
  const reader = createReader(st, { ent, failed, onChange, ui });
  const lister = createLister(st, { ent, failed, onChange, now, read: reader.read, access });

  return {
    /** The page's model. No item text except the open item's fields and the files the person opened. */
    view() {
      sync();
      const a = access(), s = standing(), L = st.list;
      return { allowed: a === 'open', state: a, opened: st.opened, type: st.type, checking: !!st.checking, error: a === 'open' ? st.error : (a === 'checking' ? s.error || '' : ''),
        at: L ? L.at : 0, total: L ? L.total : 0, more: !!L && L.loaded < L.pages, next: L ? L.loaded + 1 : 1, notice: a === 'open' ? st.notice : '',
        items: L ? L.items.map((i) => ({ ...i })) : null, open: a === 'open' ? reader.view() : null };
    },
    /** LB4.4: the open item's version to pull (libpull.js), only while Global is open to this person. */
    pullTarget() { sync(); return access() === 'open' ? reader.target() : null; },
    /** LB4.4: after a pull, load the list and the open item again (a pulled version leaves both). */
    reload() { return mayAsk() ? lister.check() : Promise.resolve(false); },
    /** LB4.4: a note at the top of Global (what a pull did), shown until the next one replaces it. */
    tell(text) { st.notice = String(text); onChange(); },
    /** Each board update: drop what may no longer be shown; check again once the last check is old enough. */
    tick() {
      sync();
      if (st.opened && mayAsk() && !st.checking && now() >= st.nextCheck) lister.check().catch((e) => console.error('[tab-board] Global check failed', e && e.name));
    },
    async handle(m) {
      const t = m.type, id = typeof m.id === 'string' ? m.id.toLowerCase() : '';
      // Open and Refresh ask the server whenever the person's standing says yes, even after a refusal: its answer decides.
      if (t === 'lgopen') { st.opened = true; if (!st.list && mayAsk()) await lister.check(); }
      else if (t === 'lgrefresh' && mayAsk()) await lister.check();
      else if (t === 'lgmore' && Number.isInteger(m.page)) await lister.more(m.page);
      else if (t === 'lgtype' && typeof m.value === 'string' && access() === 'open') await lister.setType(m.value);
      else if (t === 'lgread' && ID.test(id)) await reader.read(id);
      else if (t === 'lgclose' && st.open && st.open.id === id) { st.open = null; st.seq++; onChange(); }
      else if (t === 'lgfile' && st.open && st.open.item && st.open.id === id && st.open.item.files.some((f) => f.path === m.path)) { st.open.showing.add(m.path); onChange(); }
      else if (t === 'lgcopy' && typeof m.versionId === 'string') await reader.copy({ id, versionId: m.versionId });
    },
  };
}

module.exports = { createGlobal, copyCheck, readError, CHECK_MS, RETRY_MS };
