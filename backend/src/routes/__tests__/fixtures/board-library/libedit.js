'use strict';
// Saving, editing and deleting your own prompts on the Library page (LB1.3, CC-20261201-hn2n). Split out of libwire.js's
// createLib in the board hardening batch before LB3.4 (1.45.0), so no function is over 100 lines. Behavior is unchanged.
//   One form at a time, named by a random draft id the page was shown: a message for any other draft does nothing.
//   Names and texts from the page are checked again here (libprompts.invalid).
//   A delete can be undone for undoMs. A lock that stayed busy may be unlocked after the person confirms (D12 rule 6).
//   Failure: a failed save keeps the form with the reason; a failed delete or undo warns and changes nothing. Nothing
//   retries by itself: Save, Delete or Undo again is the retry.
const crypto = require('crypto');
const { typedMessages, invalid } = require('./libprompts');

const why = (e) => String((e && (e.code || e.name)) || 'error').slice(0, 40);
const draftId = () => crypto.randomBytes(8).toString('hex');
/** The page messages this module answers. */
const EDIT_TYPES = /^l(new|edit|save|cancel|delete|undo|fromtab)$/;

/**
 * prompts: from libprompts.createPrompts (null = saving is off). ui and tabs: as for createLib. answer(text, yes): the
 * person's confirmation, false after a time-out. find(key): an item in the current list. reload(): read the saved prompts
 * again and redraw. onChange(): redraw.
 */
function createEditor({ prompts, ui, tabs, now, undoMs, answer, find, reload, onChange }) {
  let form = null, undo = null;

  /**
   * A lock that stayed busy for 10 seconds (D12 rule 6). The Mac and Linux lock file can be left behind by a window that
   * crashed, so the person may Unlock it, after confirming every other window is closed; it is removed only if it has
   * not changed since it was shown. The Windows lock frees itself when its window ends, so it is never offered there.
   * True when the person was told what happened here.
   */
  async function lockFailed(e, what) {
    if (!e || e.why !== 'busy' || !e.shown || !prompts.unlock) return false;
    if (!(await answer(`${e.message}\n\nIf no other VS Code window is changing your saved prompts, a lock may have been left behind by a window that closed. Unlock it only if every other VS Code window that uses this Claude folder is closed: if another window is still working, both could change your saved prompts and a change could be lost.`, 'Unlock'))) return true;
    ui.info(prompts.unlock(e.shown) ? `Unlocked. ${what} again.` : 'The lock changed after it was shown, so it was left alone. Try again in a moment.');
    return true;
  }

  async function save(m) {
    if (!prompts || !form || m.key !== form.draft) return;
    const bad = invalid(m.name, m.text);
    if (bad) { form = { ...form, name: String(m.name || ''), text: String(m.text || ''), error: bad }; return onChange(); }
    try {
      const r = form.id ? await prompts.edit(form.id, { name: m.name, text: m.text }) : await prompts.add({ name: m.name, text: m.text, draft: form.draft });
      form = null;
      if (r.kept) ui.warn('The saved prompts file was damaged. It is kept as ' + r.kept + ', and a new file was started.');
    } catch (e) { form = { ...form, name: String(m.name), text: String(m.text), error: e.message }; await lockFailed(e, 'Save'); }
    reload();
  }

  async function remove(key) {
    const one = find(key);
    if (!one || one.type !== 'prompt' || !prompts) return;
    if (!(await answer(`Delete the saved prompt "${one.name}"? You can undo this for 10 seconds.`, 'Delete'))) return;
    try {
      const r = await prompts.remove(one.id);
      if (r.result) { const mineUndo = undo = { key, name: one.name, data: r.result, until: now() + undoMs }; setTimeout(() => { if (undo === mineUndo) { undo = null; onChange(); } }, undoMs); }
    } catch (e) { if (!(await lockFailed(e, 'Delete'))) ui.warn('It was not deleted: ' + e.message); }
    reload();
  }

  async function putBack(key) {
    if (!undo || undo.key !== key || now() > undo.until) return;
    const u = undo; undo = null;
    try { await prompts.restore(u.data); } catch (e) { if (!(await lockFailed(e, 'Undo'))) ui.warn('It could not be put back: ' + e.message); }
    reload();
  }

  /** "Save from this tab": the person picks a tab, then one message they typed there; it lands in the form to check. */
  async function fromTab() {
    const rows = tabs.rows().filter((r) => !r.missing);
    if (!rows.length) return ui.info('No Claude tabs are open.');
    const id = await ui.pickTab(rows);
    const row = id && rows.find((r) => r.id === id);
    if (!row) return;
    let texts = [];
    try { const f = await tabs.findFile(id); texts = f ? typedMessages(await tabs.readFile(f)) : []; } catch (e) { return ui.warn('That tab could not be read (' + why(e) + ').'); }
    if (!texts.length) return ui.info('Nothing you typed in "' + row.title + '" could be found.');
    const text = await ui.pickMessage(texts);
    if (typeof text !== 'string' || !texts.includes(text)) return;
    form = { draft: draftId(), id: '', name: '', text, from: row.title, error: '' };
    onChange();
  }

  return {
    /** The form and the undo offer, as the page sees them. */
    view: () => ({ form, undo: undo && { key: undo.key, name: undo.name } }),
    /** One page message whose type matches EDIT_TYPES. Anything it does not recognize does nothing. */
    async handle(m) {
      const str = (x) => typeof x === 'string';
      if (m.type === 'lnew' && prompts) { form = { draft: draftId(), id: '', name: '', text: '', from: '', error: '' }; onChange(); }
      else if (m.type === 'ledit' && prompts) { const p = find(m.key); if (p && p.type === 'prompt') { form = { draft: draftId(), id: p.id, name: p.name, text: p.text, from: '', error: '' }; onChange(); } }
      else if (m.type === 'lsave' && str(m.name) && str(m.text)) await save(m);
      else if (m.type === 'lcancel' && form && m.key === form.draft) { form = null; onChange(); }
      else if (m.type === 'ldelete') await remove(m.key);
      else if (m.type === 'lundo') await putBack(m.key);
      else if (m.type === 'lfromtab' && prompts && ui && tabs) await fromTab();
    },
  };
}

module.exports = { createEditor, EDIT_TYPES };
