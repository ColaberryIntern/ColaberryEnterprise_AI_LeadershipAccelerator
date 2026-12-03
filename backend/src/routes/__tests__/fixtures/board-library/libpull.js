'use strict';
// Pull a version from Global (LB4.4, CC-20261201-hn2n; execution contract C16, D2, D11, D12; M0 Q3 = B: only the Library
// approver pulls). Full build only, like the rest of the Library page.
//
//   Who: the form is drawn only when libshare.js's standing says the server named this person the Library approver
//     (GET /api/board/library/me). That only hides the form: the server decides every pull again (NotAllowed otherwise).
//   What: the open Global item's live version, exactly as read: its version id and sha256 come from libglobal.js
//     (pullTarget()), never from the page. The page sends only the item id, the version id it showed and the reason; a
//     version id that is not the open one now is refused here and nothing is sent.
//   Ask first: a confirmation that says what happens and that a pull cannot recall copies already made (libpullwarn RECALL).
//   Send: POST /api/board/library/versions/:id/pull { pullKey, sha256, reason }. The server makes the newest earlier
//     approved version live only when C16 and D2 allow it; the board shows what it says happened.
//   Idempotency: one pullKey per (version, sha256, reason). When the answer is unknown (a timeout, no connection, a 5xx
//     without a Library error class), the key is kept, and the next Pull of the same version with the same reason sends the
//     same key, so the server replays it instead of pulling twice. A known answer (success or a refusal) forgets the key.
//   Failure: one try per click (enterprise.js: 10 seconds); nothing retries by itself. Every refusal says why and changes
//     nothing on this computer. Logs: the error class only, never the reason, an item name or an email (safety rule 12).
const crypto = require('crypto');
const { errorText, outcomeKnown } = require('./libshareprep');
const { RECALL } = require('./libpullwarn');

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_REASON = 2000;
const vn = (n) => (Number.isInteger(n) ? 'version ' + n : 'that version');

/** What the server says happened, in plain words. Only version numbers: never a name, email or content. */
function outcomeText(out, t) {
  const r = out.replacement;
  const head = out.replayed ? `${Number.isInteger(t.versionNumber) ? 'Version ' + t.versionNumber : 'That version'} was already pulled by this same request.` : `Pulled ${vn(t.versionNumber)}.`;
  const tail = {
    restored: ` ${r && Number.isInteger(r.versionNumber) ? 'Version ' + r.versionNumber : 'The earlier approved version'} is the one in Global now.`,
    not_live: ' It was not the version in Global, so nothing else changed.',
    no_earlier: ' There is no earlier approved version, so nothing of this item is in Global now.',
    own_version: ' Nothing of this item is in Global now: you, or an email linked to you, submitted the version that was pulled, so your pull cannot choose what goes live. Another approver can approve the earlier version.',
    own_replacement: ' Nothing of this item is in Global now: you, or an email linked to you, submitted the earlier version, so your pull cannot put it back. Another approver can approve it.',
    lookup_unclear: ' Nothing of this item is in Global now, because Enterprise could not confirm which emails are linked to you. The Library team was told.',
  }[out.outcome] || ' Enterprise did not say what is in Global now. Press Refresh.';
  return head + tail;
}

/**
 * ent: the Enterprise client. global: libglobal.js (pullTarget(), reload(), tell()). standing(): libshare.js's. ui: { confirm }.
 * newKey(): a fresh pull key (tests pass their own).
 */
function createPuller({ ent, global: g, standing, ui, onChange = () => {}, newKey = () => 'pull-' + crypto.randomUUID() }) {
  const st = { busy: false, notice: '', problem: '', id: '', pending: null };
  const say = (id, notice, problem = '') => { Object.assign(st, { id, notice, problem }); onChange(); };

  /** Every check before anything is sent. Returns { t, reason } or a reason it is refused (a string). */
  function ready(m) {
    if (!standing().approver) return 'Only the Library approver can pull a version. Nothing was sent.';
    const t = g.pullTarget(), id = String(m.id || '').toLowerCase();
    if (!t || t.id !== id || !ID.test(String(m.versionId)) || t.versionId !== String(m.versionId).toLowerCase()) return 'The version open now is not the one you chose. Nothing was sent. Read it again, then pull.';
    const reason = typeof m.reason === 'string' ? m.reason.trim() : '';
    if (!reason) return 'Write why it is pulled. The reason is required. Nothing was sent.';
    if (reason.length > MAX_REASON) return `The reason is longer than ${MAX_REASON} characters. Nothing was sent.`;
    return { t, reason };
  }

  /** The same key for the same version, sha256 and reason while its answer is unknown; a new one otherwise. */
  function keyFor(t, reason) {
    const p = st.pending, fp = JSON.stringify([t.versionId, t.sha256, reason]);
    if (p && p.fp === fp) return p.key;
    st.pending = { key: newKey(), fp };
    return st.pending.key;
  }

  async function pull(m) {
    const r = ready(m), id = String(m.id || '').toLowerCase();
    if (typeof r === 'string') return say(id, '', r);
    const { t, reason } = r;
    const ok = await ui.confirm(`Pull ${vn(t.versionNumber)} of "${t.name}" from Global?\n\nNobody can add or update to it after this. The newest earlier approved version goes back in its place only if the Library rules allow it; otherwise nothing of this item is in Global.\n\n${RECALL}`, 'Pull');
    if (!ok) return;
    const key = keyFor(t, reason);
    let out;
    try { out = await ent.post(`/api/board/library/versions/${t.versionId}/pull`, { pullKey: key, sha256: t.sha256, reason }); } catch (e) {
      console.error('[tab-board] library pull failed', e && (e.serverClass || e.errorClass || e.name));
      if (outcomeKnown(e)) { st.pending = null; return say(id, '', 'Not pulled: ' + errorText(e)); }
      return say(id, '', 'It is not known whether it was pulled (' + errorText(e) + ') Press Pull again with the same reason: the same request is sent, so it cannot pull twice.');
    }
    st.pending = null;
    if (!out || out.status !== 'pulled' || typeof out.outcome !== 'string') return say(id, '', 'Enterprise sent an answer the board could not read. Press Refresh to see what is in Global now.');
    // Said at the top of Global (not in the form): a pulled version usually leaves the list, and its open item with it.
    say(id, '');
    try { await g.reload(); } finally { g.tell(outcomeText(out, t)); }
  }

  return {
    /** One lgpull from the page (a click on the form's Pull button). One at a time. */
    async handle(m) {
      if (st.busy) return;
      st.busy = true; onChange();
      try { await pull(m); } catch (e) {
        console.error('[tab-board] library pull did not finish', e && (e.errorClass || e.name));
        say(String(m.id || ''), '', 'The pull did not finish. Press Refresh to see what is in Global now.');
      } finally { st.busy = false; onChange(); }
    },
    /** The form's model for the open item: null for anyone but the approver. */
    view(open) {
      if (!open || !standing().approver) return null;
      const mine = st.id === open.id;
      return { busy: st.busy, notice: mine ? st.notice : '', problem: mine ? st.problem : '', unknown: !!st.pending && mine && !!st.problem, recall: RECALL };
    },
  };
}

module.exports = { createPuller, outcomeText, MAX_REASON };
