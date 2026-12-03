'use strict';
// Sending one decision on a Library share (LB3.2, CC-20261201-hn2n; execution contract C4, C8, C10, C11; M0 Q3 = B). Split
// from libreview.js, which keeps the reading state this uses. Full build only (checkInternVsix.js).
//
//   decide  approve (only from the panel, only once every required range was shown, then confirmed with Cancel first so
//           Enter cancels, naming the item and the audience), send back or reject (a note, from the card or the panel).
//           The body's sha256, expectedLiveVersionId and audience come from the loaded data, never from the page.
//   send    POST /api/board/library/shares/:id/decide. No answer (timeout, network, 5xx, 429): the decision stays PENDING
//           with its exact body, and Try again resends that identical body with the same decisionKey (re-reading the tracker
//           could change expectedLiveVersionId, which the server would refuse as IdempotencyConflict). An answer (4xx)
//           clears it: OwnShare marks the share as the approver's own; ContentChanged and LiveVersionChanged mark it stale,
//           so the next read resets progress and shows the new version.
// One decision at a time per share: a second click while the first is working does nothing.
const crypto = require('crypto');

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const AUDIENCE = { employees: 'employees only', employees_and_interns: 'employees and interns' };
const VERB = { approve: 'approve', send_back: 'send back', reject: 'reject' };
const NOTE_MAX = 2000; // NOTE_MAX in libraryDecide.ts
const STATUS = { approved: 'Approved. It is live in the Library.', sent_back: 'Sent back to the sender with a note.', rejected: 'Rejected. The sender reads the reason.',
  withdrawn: 'The sender withdrew this share. There is nothing to decide.', pulled: 'This version was pulled. There is nothing to decide.' };
// Errors that are an answer: the decision did not happen and will not. Anything else may have landed, so it stays pending.
const ANSWERED = new Set(['AuthError', 'ForbiddenError', 'ValidationError']);
const NEWER = new Set(['ContentChanged', 'LiveVersionChanged']);
const newKey = () => 'lb-' + crypto.randomUUID();

/** c: { ent, ui, shares, pending, ownOf(id), markOwn(id), fetch(id), reload(), idle(), repaint(id) } from libreview.js. */
function createDecider(c) {
  const busy = new Set();
  const warn = (m) => c.ui.showWarningMessage(m);

  /** Cancel first, so Enter in the box cancels: approving takes choosing Approve (C8: the item and the audience named). */
  async function confirm(title, yes, detail) {
    const p = await c.ui.showQuickPick([{ label: 'Cancel', description: 'Nothing is sent', go: false }, { label: yes, description: detail, go: true }],
      { title, placeHolder: 'Cancel is selected. Choose the second line to go ahead.', ignoreFocusOut: true });
    return !!(p && p.go);
  }

  async function noteFor(decision, name) {
    const v = await c.ui.showInputBox({ title: decision === 'send_back' ? `Send back "${name}": what should they change?` : `Reject "${name}": the reason they will read`,
      prompt: 'The sender reads this in My shares.', ignoreFocusOut: true,
      validateInput: (x) => (!x.trim() ? 'Write a note' : x.trim().length > NOTE_MAX ? `Up to ${NOTE_MAX} characters` : null) });
    return v && v.trim() && v.trim().length <= NOTE_MAX ? v.trim() : '';
  }

  /** The body for a new decision, or null when it is refused or cancelled. s: the share's reading state. */
  async function bodyFor(decision, s, shown) {
    const d = s.data;
    if (decision !== 'approve') {
      const note = await noteFor(decision, d.name);
      return note ? { decision, decisionKey: newKey(), sha256: d.sha256, expectedLiveVersionId: d.expectedLiveVersionId, note } : null;
    }
    if (!shown) return null; // Approve only from the panel
    const left = s.plan.required.filter((p) => !s.seen.has(p)).length;
    if (left) { warn(`Approve stays off until every part has been shown: ${left} still to read.`); return null; }
    const aud = AUDIENCE[s.audience];
    if (!aud) return null;
    if (!await confirm(`Approve "${d.name}" (Library ${d.type}) for ${aud}?`, `Approve "${d.name}" for ${aud}`,
      d.live ? `Replaces version ${d.live.versionNumber || ''} in the Library` : 'Adds it to the Library')) return null;
    return { decision, decisionKey: newKey(), sha256: d.sha256, expectedLiveVersionId: d.expectedLiveVersionId, audience: s.audience };
  }

  /** One decision on one share. `shown`: the panel's reading state the click came from (approve needs it). */
  async function decide(id, decision, h = {}, shown = null) {
    if (!ID.test(String(id)) || !VERB[decision] || busy.has(id)) return;
    busy.add(id);
    try {
      await c.idle(); // a key the board is typing into a new tab must never land in a decision
      if (c.pending.has(id)) {
        const p = c.pending.get(id), verb = VERB[p.body.decision];
        if (await confirm(`Your ${verb} on "${p.name}" got no answer`, `Send the same ${verb} again`, 'It cannot count twice')) await send(id, h);
        return;
      }
      const mine = c.ownOf(id);
      if (mine !== false) return warn(mine ? 'You shared this, so someone else decides it.' : 'The board has not yet checked whether you shared this. Refresh in a minute.');
      if (decision !== 'approve') { try { await c.fetch(id); } catch (e) { return warn('Could not read that share: ' + e.message); } }
      const s = c.shares.get(id);
      if (!s || (shown && shown !== s)) return warn('That share changed. Nothing was sent: read it again.');
      if (s.data.status !== 'submitted') return warn(STATUS[s.data.status] || 'This share is not waiting for a decision.');
      const key = s.plan.progressKey;
      const body = await bodyFor(decision, s, shown);
      if (!body) return;
      if (c.shares.get(id) !== s || s.plan.progressKey !== key || s.data.status !== 'submitted') return warn('That share changed while you were deciding. Nothing was sent: read it again.');
      c.pending.set(id, { body, name: s.data.name });
      await send(id, h);
    } finally { busy.delete(id); }
  }

  async function send(id, h) {
    const p = c.pending.get(id);
    try {
      const out = await c.ent.post(`/api/board/library/shares/${id}/decide`, p.body);
      c.pending.delete(id);
      const s = c.shares.get(id);
      if (s) s.data = { ...s.data, status: out.status, audience: out.audience, versionNumber: out.versionNumber };
      c.ui.setStatusBarMessage(`$(check) ${out.replayed ? 'Already decided' : 'Decided'}: ${VERB[p.body.decision]} "${p.name.slice(0, 40)}"`, 6000);
    } catch (e) {
      if (!ANSWERED.has(e && e.errorClass)) { warn(`No answer on "${p.name}" (${e.message}). Nothing is lost: Try again sends exactly the same decision.`); return (h.rerender || (() => c.repaint(id)))(); }
      c.pending.delete(id);
      const s = c.shares.get(id);
      if (e.serverClass === 'OwnShare') c.markOwn(id);
      if (NEWER.has(e.serverClass) && s) s.stale = true;
      warn(`Not decided: ${e.message}`);
    }
    await c.reload();
    await (h.repaint || (() => c.repaint(id)))();
  }

  return { decide };
}

module.exports = { createDecider, AUDIENCE, VERB, STATUS, ID };
