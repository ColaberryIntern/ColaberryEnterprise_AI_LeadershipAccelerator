'use strict';
// Library page controller (LB1.2 and LB1.3, CC-20261201-hn2n): the skills, commands and saved prompts on this computer
// ("Mine"), Read, Use, and saving, editing and deleting your own prompts.
//   When: the list is read when the board first asks for it, on Refresh, and again once it is over 5 minutes old. Read
//     opens one item at a time, only when asked. Only the first file's text goes to the page at first; every other file's
//     text goes only after the person opens it, so a large item never rides on every board update.
//   Trust: every message names an item by the key the page was shown. A key that is not in the current list, or a file
//     that is not in the open item, is ignored. Names and texts from the page are checked again here (libprompts.js).
//   Use (C21, D13): a skill or command is only FILLED IN as /name in one new tab, after a fresh list, the D13 checks
//     (libuse.js) and the person's confirmation, all inside one turn of the window's tab queue; Enter is never pressed.
//     A saved prompt is sent as its text through openWithPrompt (P1 first). A double click starts one Use.
//   Failure: a list read that throws keeps the last good list and shows why. Read's own problems are rows in its panel.
//     A Read that finishes after a newer Read or Close is dropped. A failed save changes nothing and says why. A
//     confirmation not answered in 60 seconds counts as cancelled, and an answer after that does nothing.
//     Nothing retries by itself; Refresh, Use or Save again is the retry.
//   Saving, editing, deleting and undo (LB1.3): libedit.js. It was split out of createLib, with Use and the timed
//     confirmation moved to their own functions below, in the hardening batch before LB3.4 (1.45.0), so that no function
//     is over 100 lines. Behavior is unchanged.
//   Share (LB3.1): libshare.js, when an Enterprise client is given. Each item says whether it can be shared ('' = yes,
//     a reason = no, null = sharing is not open to this person, so no Share button at all).
//   Global (LB3.3): libglobal.js, with the same client, using libshare's standing (who may see it). Mine never waits on it.
//   Add to mine and Remove (LB4.1): libadd.js, with the same client. Prompts added from Global are listed with the saved
//     prompts, and each Use checks them again with P1 to P5 (C6b); one that no longer passes is not typed, and the board
//     says why. A skill or prompt from Global gets a Remove button in Mine.
//   Update available, Compare, Update, Keep mine and Restore previous (LB4.2): libupdate.js, through the adder. Each Mine
//     item from Global carries its Library item id (libId), which the page sends back; libupdate checks it again.
//   Pull (LB4.4): libpull.js, on Global's open item, for the Library approver only (the server decides again). Use of a
//     skill, command or prompt whose version is known to be pulled asks first (D12 rule 7; libuse.js pulledAsk).
const path = require('path');
const { readMine, readFiles } = require('./libread');
const { check, promptStart, pulledAsk } = require('./libuse');
const { queue: shared } = require('./tabqueue');
const { createShares } = require('./libshare');
const { createGlobal } = require('./libglobal');
const { createEditor, EDIT_TYPES } = require('./libedit');
const { createAdder } = require('./libadd');
const { useCheck } = require('./libglobalprompts');
const { createPuller } = require('./libpull');

const STALE_MS = 5 * 60e3, ANSWER_MS = 60e3, UNDO_MS = 10e3, SAVED = 'Saved on this computer';

/** The parts of one item the page needs. Text and file details stay here until Read. */
const slim = (i) => ({ key: i.key, type: i.type, source: i.source, name: i.name, description: i.description, where: i.where, hasScripts: i.hasScripts, problem: i.problem });
const why = (e) => String((e && (e.code || e.name)) || 'error').slice(0, 40);
const firstLine = (t) => (String(t).split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '').slice(0, 300);
const asItem = (p) => ({ key: 'p' + p.id, id: p.id, type: 'prompt', source: 'saved', name: p.name, description: firstLine(p.text), where: SAVED, hasScripts: false, problem: '', text: p.text });
/** A prompt added from Global (LB4.1): Use and Remove, never Edit or Delete (it is changed only by its own actions). */
const asLibItem = (e) => ({ key: 'g' + e.itemId, lib: e.itemId, type: 'prompt', source: 'saved', name: e.name, description: firstLine(e.text), where: 'Saved from Global', hasScripts: false, problem: '', text: e.text });

/** C6b: a prompt from Global, read again from the file, must pass P1 to P5 now. { text } to type, or { no: why }. */
function libraryPrompt(one, adder) {
  const now = adder && adder.globalPrompts && adder.globalPrompts.list().find((e) => e.itemId === one.lib);
  if (!now) return { no: `"${one.name}" is no longer in your saved prompts, so nothing was typed.` };
  const c = useCheck(now.name, now.text);
  return c.ok ? { text: now.text } : { no: `"${now.name}" came from Global and was changed on this computer. It no longer passes the safety check, so Tab Board did not type it: ${c.reasons.join(' ')}` };
}

/** answer(text, yes): the person's answer, or false after answerMs. An answer after that does nothing. */
function timedConfirm(ui, answerMs) {
  return (text, yes) => {
    let timer;
    const late = new Promise((r) => { timer = setTimeout(() => r(false), answerMs); });
    return Promise.race([Promise.resolve(ui.confirm(text, yes)).then((a) => !!a, () => false), late]).finally(() => clearTimeout(timer));
  };
}

/**
 * Use one item. A saved prompt is sent as its text (P1 first). A skill or command goes from a fresh list to its
 * filled-in name in one turn of the tab queue, so no other action can type in that tab (D13). fresh(list) stores the
 * fresh list. Throws only what the caller reports as "Use did not finish".
 */
/**
 * Ali 2026-12-03 (CC-20261201-4x3a): "they should not be run on a brand new tab. We should have the option to choose the
 * tab ... don't try to guess the tab." Every Use asks which Claude tab, with nothing chosen for him; "A new Claude tab"
 * is the last choice. Returns a tab id, 'new', or undefined (cancelled). A ui without pickUseTab (older test rigs) keeps
 * the new-tab behavior; the real ui (libui.js) always has it.
 */
async function pickTarget(one, ui, tabs, on) {
  const rows = (tabs.rows() || []).filter((r) => r && r.id && !r.unlisted);
  // Run from a card (Ali 2026-12-04): the card IS the choice, so nothing is asked; a card whose tab is gone does nothing.
  if (on !== undefined) return rows.some((r) => r.id === on) ? on : undefined;
  if (typeof ui.pickUseTab !== 'function') return 'new';
  const got = await ui.pickUseTab(rows, one.type === 'prompt' ? one.name : '/' + (one.fillName || one.name));
  return got === 'new' || rows.some((r) => r.id === got) ? got : undefined;
}

/** Sends text into the tab Ali picked (tabs.push: the board's checked paste-and-Enter); says what happened. */
async function sendToTab(target, text, what, { ui, tabs }) {
  const row = (tabs.rows() || []).find((r) => r.id === target), title = row ? row.title : 'that tab';
  const why = await tabs.push(target, text);
  if (why === 'silent') return; // opening the tab already explained why it could not
  if (why) ui.warn('Use ' + what + ' in "' + title + '": ' + why + '.');
  else ui.info('Sent ' + what + ' to "' + title + '".');
}

async function useItem(one, key, { ui, tabs, queue, readList, answer, fresh, adder, on }) {
  // LB4.4 (D12 rule 7): a version known to be pulled asks first. From the saved pull record only: no network.
  const pulled = () => pulledAsk(one, adder && adder.pulls ? adder.pulls.view().warnings : []);
  if (one.type === 'prompt') {
    if (one.lib) { const g = libraryPrompt(one, adder); if (g.no) return ui.warn(g.no); one = { ...one, text: g.text }; }
    const ask = pulled();
    if (ask && !(await answer(ask, 'Use anyway'))) return;
    const stop = promptStart(one.text);
    if (stop) { if (await ui.warn(stop, 'Copy') === 'Copy') await ui.copy(one.text); return; }
    const target = await pickTarget(one, ui, tabs, on);
    if (target === undefined) return;
    if (target !== 'new') return sendToTab(target, one.text, '"' + one.name + '"', { ui, tabs });
    const sent = await tabs.send(one.text);
    if (sent) ui.warn('Use "' + one.name + '": ' + sent + '.');
    return;
  }
  const target = await pickTarget(one, ui, tabs, on);
  if (target === undefined) return;
  let ask2 = null; // a picked tab is typed into after this turn ends: the push takes its own turn
  await queue.turn('Use /' + (one.fillName || one.name), async () => {
    let list;
    try { list = await readList(); } catch (e) { return ui.warn('The list could not be read again (' + why(e) + '), so nothing was filled in.'); }
    fresh(list);
    const c = check(key, list);
    if (!c.ok) return ui.warn(c.why);
    const ask = pulled();
    if (ask && !(await answer(ask, 'Use anyway'))) return;
    if (target !== 'new') {
      const row = (tabs.rows() || []).find((r) => r.id === target);
      const confirm = [`Use ${c.text} in "${row ? row.title : 'the tab you picked'}"? The board sends that tab: Use the ${c.text} ${one.type === 'command' ? 'command' : 'skill'}.`, ...c.confirm.split('\n\n').slice(1)].join('\n\n');
      if (await answer(confirm, 'Use ' + c.text)) ask2 = c.text;
      return;
    }
    if (!(await answer(c.confirm, 'Fill in ' + c.text))) return;
    const got = await tabs.fill(c.text);
    ui.info(`${c.text} is filled in a new Claude tab. Check what is highlighted in its menu, then press Enter.` + (got && got.listed === false ? ' The new tab has not appeared yet: other tabs will not be typed in until it does.' : ''));
  });
  // In a tab that exists the name goes in a plain sentence, never as a typed /name, so no menu can pick something else.
  if (ask2) await sendToTab(target, `Use the ${ask2} ${one.type === 'command' ? 'command' : 'skill'}.`, ask2, { ui, tabs });
}

/** ui: { confirm(text, yes), info(text), warn(text, ...actions), copy(text), pickTab(rows), pickMessage(texts) }.
 *  pickUseTab(rows, name) -> tab id | 'new' | undefined.
 *  tabs: { rows(), findFile(id), readFile(path), fill(text), send(text), push(id, text) }. prompts: from libprompts.createPrompts. */
function createLib({ folder, home, onChange = () => {}, now = Date.now, reader = { readMine, readFiles }, prompts = null, ui = null, tabs = null, queue = shared, answerMs = ANSWER_MS, undoMs = UNDO_MS, ent = null, sharesOpts = {}, addOpts = {} }) {
  let mine = null, at = 0, error = '', running = null, open = null, seq = 0, saved = [], damaged = false, using = false;
  const shares = ent ? createShares({ home, ent, items: () => all(), readFiles: (one) => reader.readFiles(one, folder, home), onChange: () => onChange(), ui, now, ...sharesOpts }) : null;
  const globe = shares ? createGlobal({ ent, standing: shares.standing, ui, now, onChange: () => onChange(),
    recheck: () => shares.read(true).catch((e) => console.error('[tab-board] library standing read failed', e && e.name)) }) : null;
  // LB4.4: the approver's Pull, on Global's open item. The form shows only for the Library approver; the server decides.
  const puller = globe ? createPuller({ ent, global: globe, standing: shares.standing, ui, onChange: () => onChange() }) : null;
  /** Global's model, with the Pull form's model on the open item (null for anyone but the approver). */
  const globalView = () => { const v = globe.view(); if (v.open && puller) v.open.pull = puller.view(v.open); return v; };
  const answer = timedConfirm(ui, answerMs);
  const adder = ent && home ? createAdder({ claudeDir: home, ent, prompts, ui, now, onChange: () => { loadSaved(); onChange(); }, ...addOpts }) : null;
  const editor = createEditor({ prompts, ui, tabs, now, undoMs, answer, find: (key) => find(key), reload: () => { loadSaved(); onChange(); }, onChange: () => onChange() });

  function loadSaved() {
    if (!prompts) return;
    try { const got = prompts.list(); saved = [...got.prompts.map(asItem), ...Object.values(got.library || {}).filter((e) => !e.removed).map(asLibItem)]; damaged = got.damaged; } catch (e) { saved = []; damaged = false; error = error || 'saved prompts: ' + why(e); }
  }
  function load() {
    if (running) return running;
    running = (async () => {
      try { mine = await reader.readMine(folder, home); error = ''; } catch (e) { error = why(e); }
      loadSaved();
      at = now(); running = null;
      if (open && !find(open.key)) { open = null; seq++; } // the open item is gone from the list, so its panel closes
      onChange();
    })();
    return running;
  }
  const all = () => [...(mine ? mine.items : []), ...saved];
  const find = (key) => (typeof key === 'string' ? all().find((i) => i.key === key) : undefined);

  async function read(key) {
    const one = find(key);
    if (!one) return;
    const my = ++seq;
    open = { key, loading: true, files: [], showing: new Set() };
    onChange();
    let files;
    if (one.type === 'prompt') files = [{ path: one.name, size: Buffer.byteLength(one.text), text: one.text }];
    else try { files = await reader.readFiles(one, folder, home); } catch (e) { files = [{ path: one.name, size: 0, problem: 'It could not be read (' + why(e) + ').' }]; }
    if (my !== seq) return; // a newer Read or a Close came first
    const first = files.find((f) => f.text !== undefined);
    open = { key, loading: false, files, showing: new Set(first ? [first.path] : []) };
    onChange();
  }

  /** Use: one at a time; a double click starts one. */
  async function use(key, on) {
    const one = find(key);
    if (!one || using || !ui || !tabs) return;
    using = true;
    try {
      await useItem(one, key, { ui, tabs, queue, answer, adder, on, readList: () => reader.readMine(folder, home), fresh: (list) => { mine = list; at = now(); onChange(); } });
    } catch (e) { ui.warn('Use did not finish: ' + e.message); } finally { using = false; }
  }

  /**
   * ▶ Run on a card (Ali 2026-12-04: "run a prompt or a skill directly on a card ... It's awkward having to go to the
   * library every time"). Pick a saved prompt, skill or command; it runs in THAT card's tab through the same Use, with
   * the same checks. Reads the list first if the Library page was never opened.
   */
  async function runOn(tabId) {
    if (using || !ui || !tabs || typeof ui.pickRun !== 'function') return;
    const row = (tabs.rows() || []).find((r) => r && r.id === tabId && !r.unlisted);
    if (!row) return ui.warn('That tab is not open any more, so nothing was run.');
    if (!mine) await load();
    const runnable = all().filter((i) => ['prompt', 'skill', 'command'].includes(i.type) && !i.problem);
    if (!runnable.length) return ui.info('You have no saved prompts, skills or commands yet. Save one on the Library page.');
    const key = await ui.pickRun(runnable.map(slim), row.title);
    if (typeof key === 'string' && find(key)) await use(key, tabId);
  }

  function view() {
    const file = (f) => ({ path: f.path, size: f.size, problem: f.problem || '', more: !!f.more, canShow: f.text !== undefined, text: open.showing.has(f.path) ? f.text : undefined });
    const ed = editor.view();
    return { folder: folder ? { name: path.basename(folder), path: folder } : null, loading: !mine && !error, error, at,
      items: all().map((i) => { const g = adder && adder.libOf(i); return { ...slim(i), share: shares && !i.lib ? shares.shareable(i) : null, fromGlobal: !!g, libId: g ? g.itemId : null }; }), share: shares ? shares.view() : null,
      global: globe ? globalView() : null, add: adder ? adder.view() : null, problems: mine ? mine.folders : [], more: !!(mine && mine.more), complete: !!(mine && mine.complete),
      open: open && { key: open.key, loading: open.loading, files: open.files.map(file) },
      canSave: !!prompts, damaged, form: ed.form, undo: ed.undo, using };
  }

  return {
    /** Starts a read when there is no list yet or it is stale, without waiting for it, and returns the page's model. */
    tick() { if (!running && (!at || now() - at > STALE_MS)) load(); if (shares) shares.read().catch((e) => console.error('[tab-board] library shares read failed', e && e.name)); if (globe) globe.tick();
      if (adder) adder.tick().catch((e) => console.error('[tab-board] library add check failed', e && e.name)); return view(); },
    /** LB4.1: Add to mine and Remove (libadd.js), for tests and the page. */
    adder,
    view,
    /** One message from the page. Anything else, or an unknown key, does nothing. */
    async handle(m) {
      if (m.type === 'lrefresh') await load();
      else if (m.type === 'lread') await read(m.key);
      else if (m.type === 'lclose' && open && m.key === open.key) { open = null; seq++; onChange(); }
      else if (m.type === 'lfile' && open && !open.loading && m.key === open.key && open.files.some((f) => f.path === m.id && f.text !== undefined)) { open.showing.add(m.id); onChange(); }
      else if (m.type === 'luse') await use(m.key);
      else if (m.type === 'lrunon' && typeof m.id === 'string') await runOn(m.id);
      else if (EDIT_TYPES.test(m.type)) await editor.handle(m);
      else if (adder && /^lgadd(pick|close|settle)?$/.test(m.type)) await adder.handle(m);
      else if (adder && /^lup(compare|do|keep|restore|close)$/.test(m.type) && typeof m.id === 'string') await adder.updates.handle(m, m.id.toLowerCase());
      else if (adder && m.type === 'lmremove') { const one = find(m.key); if (one) await adder.remove(adder.libOf(one)); }
      else if (puller && m.type === 'lgpull') await puller.handle(m); // LB4.4
      else if (globe && /^lg(open|refresh|more|type|read|close|file|copy)$/.test(m.type)) await globe.handle(m);
      else if (shares && /^ls(hare|prev|edit|send|retry|cancel|look|forget|withdraw|fix|mine)$/.test(m.type)) await shares.handle(m);
    },
  };
}

module.exports = { createLib, STALE_MS, ANSWER_MS, UNDO_MS };
