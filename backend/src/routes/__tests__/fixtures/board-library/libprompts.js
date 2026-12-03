'use strict';
// Saved prompts: text the person saved on the board, kept only on this computer in
// <Claude folder>/tab-board/library/prompts.json (LB1.3, CC-20261201-hn2n). Nothing here sends anything anywhere.
//   Every change takes the Library lock (liblock.js, D12 rule 6), reads the latest file, applies ONE change, writes a
//   temporary file, flushes it, keeps the previous file as prompts.json.bak, and renames the new one into place. So two
//   windows saving at once both keep their save, and a crash leaves either the old file or the new one.
//   A damaged file is kept under a new name (prompts.damaged-<time>.json) and the person is told. It is never replaced
//   by an empty list: the next change starts a new file and the damaged one stays where it was moved.
//   A double click saves once: each Save carries a draft id, and a draft id that was already saved returns that prompt.
// Failure: a busy lock, a failed write or a lost lock throws, and the file on disk is unchanged. Nothing retries.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createLock } = require('./liblock');

const LIMITS = { name: 80, text: 256 * 1024, count: 500 };
const bytes = (s) => Buffer.byteLength(String(s), 'utf8');

/** '' when a name and text may be saved, or why not. */
function invalid(name, text) {
  const n = String(name || '').trim();
  if (!n) return 'Give the prompt a name.';
  if (n.length > LIMITS.name) return `The name is too long: at most ${LIMITS.name} characters.`;
  if (/[\p{Cc}\p{Zl}\p{Zp}]/u.test(n)) return 'The name must be one line.';
  if (!String(text || '').trim()) return 'The prompt is empty.';
  if (bytes(text) > LIMITS.text) return 'The prompt is larger than 256 KB, so it cannot be saved.';
  return '';
}

/** One stored prompt, or null when it is not one. */
function clean(p) {
  if (!p || typeof p !== 'object' || typeof p.id !== 'string' || !/^[0-9a-f]{16}$/.test(p.id) || invalid(p.name, p.text)) return null;
  return { id: p.id, name: String(p.name).trim(), text: String(p.text), created: Number(p.created) || 0, updated: Number(p.updated) || 0, draft: typeof p.draft === 'string' ? p.draft.slice(0, 40) : '' };
}

/** The Global prompts section (LB4.1): { <itemId>: entry }, or null when it is not one (the file then counts as damaged). */
const ITEM_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function libraryOf(v) {
  if (v === undefined) return {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  for (const [k, e] of Object.entries(v)) {
    if (!ITEM_ID.test(k) || !e || typeof e !== 'object' || e.itemId !== k || typeof e.text !== 'string' || typeof e.name !== 'string'
      || !Array.isArray(e.changes) || !Array.isArray(e.backups) || !Number.isInteger(e.next)) return null;
  }
  return v;
}

function createPrompts({ claudeDir, lock = createLock({ claudeDir }), now = Date.now, newId = () => crypto.randomBytes(8).toString('hex') }) {
  const dir = path.join(claudeDir, 'tab-board', 'library'), file = path.join(dir, 'prompts.json');
  // One change at a time inside this window (D12 rule 6). Needed: the Mac and Linux lock refuses a second take by the
  // same window, so without this a second save while the first runs would fail instead of waiting its turn.
  let chain = Promise.resolve();

  // { prompts, damaged, library }: damaged when the file is there but is not a valid prompts file. `library`: the prompts
  // added from Global (LB4.1, D12 rule 7), by item id, in this same file (libglobalprompts.js).
  function read() {
    let raw;
    try { raw = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return { prompts: [], damaged: false, library: {} }; throw e; }
    try {
      const j = JSON.parse(raw);
      if (!j || j.version !== 1 || !Array.isArray(j.prompts)) return { prompts: [], damaged: true, library: {} };
      const prompts = j.prompts.map(clean), library = libraryOf(j.library);
      return prompts.every(Boolean) && library ? { prompts, damaged: false, library } : { prompts: [], damaged: true, library: {} };
    } catch { return { prompts: [], damaged: true, library: {} }; }
  }

  function write(prompts, library = {}) {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = path.join(dir, `prompts.${crypto.randomBytes(6).toString('hex')}.tmp`);
    const h = fs.openSync(tmp, 'wx');
    try { fs.writeSync(h, JSON.stringify({ version: 1, prompts, ...(Object.keys(library).length ? { library } : {}) }, null, 2)); fs.fsyncSync(h); } finally { fs.closeSync(h); }
    try {
      if (!lock.own()) throw new Error('The Library lock was lost (another window unlocked it), so nothing was saved.');
      if (fs.existsSync(file)) fs.copyFileSync(file, file + '.bak');
      fs.renameSync(tmp, file);
    } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
  }

  // One change under the lock on the latest file: fn(prompts, library) -> { prompts?, library?, result }; with neither,
  // nothing is written. fn may be async (a Global prompt checks its version's status before the save).
  function change(fn) {
    const run = chain.then(() => lock.with(async () => {
      let { prompts, damaged, library } = read(), kept = '';
      const out = await fn(prompts.map((p) => ({ ...p })), JSON.parse(JSON.stringify(library)));
      if (!out.prompts && !out.library) return { result: out.result, damaged: damaged ? file : '' };
      if (damaged) { kept = path.join(dir, `prompts.damaged-${now()}.json`); fs.renameSync(file, kept); }
      write(out.prompts || prompts, out.library || library);
      return { result: out.result, kept };
    }));
    chain = run.then(() => undefined, () => undefined);
    return run;
  }

  const fail = (why) => { throw Object.assign(new Error(why), { why }); };
  return {
    file,
    change, // LB4.1: one change under the lock on the latest file, for Global prompts (libglobalprompts.js)
    /** Mac and Linux Unlock (D12 rule 6): removes the lock file only if it is unchanged since it was shown. */
    unlock: (shown) => lock.unlock(shown),
    // { prompts, damaged } without the lock: what the page shows; `library` too, only when it has prompts from Global (LB4.1)
    list: () => { const r = read(); return Object.keys(r.library).length ? r : { prompts: r.prompts, damaged: r.damaged }; },
    /** Saves a new prompt. draft: the page's id for this Save, so a double click saves once. */
    add({ name, text, draft = '' }) {
      const bad = invalid(name, text);
      if (bad) return Promise.reject(Object.assign(new Error(bad), { why: bad }));
      return change((ps) => {
        const same = draft && ps.find((p) => p.draft === String(draft).slice(0, 40));
        if (same) return { result: same };
        if (ps.length >= LIMITS.count) fail(`There are already ${LIMITS.count} saved prompts. Delete one first.`);
        const p = { id: newId(), name: String(name).trim(), text: String(text), created: now(), updated: now(), draft: String(draft).slice(0, 40) };
        return { prompts: [...ps, p], result: p };
      });
    },
    edit(id, { name, text }) {
      const bad = invalid(name, text);
      if (bad) return Promise.reject(Object.assign(new Error(bad), { why: bad }));
      return change((ps) => {
        const i = ps.findIndex((p) => p.id === id);
        if (i < 0) fail('That prompt is no longer saved.');
        if (ps[i].name === String(name).trim() && ps[i].text === String(text)) return { result: ps[i] };
        ps[i] = { ...ps[i], name: String(name).trim(), text: String(text), updated: now() };
        return { prompts: ps, result: ps[i] };
      });
    },
    /** Removes one prompt and returns { prompt, at } so it can be put back. */
    remove(id) {
      return change((ps) => {
        const at = ps.findIndex((p) => p.id === id);
        if (at < 0) return { result: null };
        const [prompt] = ps.splice(at, 1);
        return { prompts: ps, result: { prompt, at } };
      });
    },
    /** Undo of remove: puts it back where it was, unless it is already there. */
    restore({ prompt, at }) {
      return change((ps) => {
        if (ps.some((p) => p.id === prompt.id)) return { result: false };
        ps.splice(Math.min(at, ps.length), 0, prompt);
        return { prompts: ps, result: true };
      });
    },
  };
}

// Text the person typed in a Claude tab, from its transcript (newest first). Never Claude's replies, tool results,
// hidden (meta) messages, side chains or local commands and their output.
const NOT_TYPED = /^\s*<(command-name|command-message|command-args|local-command-stdout|local-command-stderr|local-command-caveat|bash-input|bash-stdout|bash-stderr|system-reminder|user-memory-input)>/;
function typedMessages(jsonl, max = 50) {
  const out = [], seen = new Set();
  for (const line of String(jsonl || '').split(/\r?\n/)) {
    if (!line.includes('"user"')) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    // The role check is a BACKUP of the type check: a 'user' line always carries a user message today.
    if (!o || o.type !== 'user' || o.isMeta || o.isSidechain || o.toolUseResult !== undefined || !o.message || o.message.role !== 'user') continue;
    const c = o.message.content;
    const text = typeof c === 'string' ? c : Array.isArray(c) && c.length && c.every((b) => b && b.type === 'text' && typeof b.text === 'string') ? c.map((b) => b.text).join('\n') : null;
    if (!text || !text.trim() || NOT_TYPED.test(text) || /^\[Request interrupted/.test(text.trim())) continue;
    if (seen.has(text)) continue;
    seen.add(text); out.push(text);
  }
  return out.reverse().slice(0, max);
}

module.exports = { createPrompts, typedMessages, invalid, LIMITS };
