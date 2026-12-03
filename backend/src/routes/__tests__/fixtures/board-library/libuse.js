'use strict';
// The rules for Use (C21, D13, load-time-risks.md P1; LB1.3, CC-20261201-hn2n). Pure: no file, tab or VS Code access.
// For a skill or command the board only FILLS IN "/name" and the person presses Enter: Claude Code decides what a name
// runs, which can be something the board cannot see. These rules decide whether a name may be filled in at all, and
// what the person is told first. The board never says which item will run.
// LB4.4: pulledAsk() is the question Use asks first for an item whose version is known to be pulled (D12 rule 7).

/** Letters and numbers from any language, ".", "_", "-" and ":", no spaces, 1 to 100 characters. */
const FILLABLE = /^[\p{L}\p{N}._:-]{1,100}$/u;
const WARN = 'Claude Code decides what this name runs. It could be something Tab Board cannot see. Check what is highlighted before you press Enter.';
const UNSURE = 'Tab Board could not check every item\'s name.';

/** How names are compared: NFKC, any case, with spaces, invisible characters, ":", "_" and every kind of dash ignored. */
const fold = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/[\s\p{Cf}:_\p{Pd}−﹣－]/gu, '');

/** Every name an item answers to: the one that would be filled in, and its settings name when it has a value. */
function namesOf(i) {
  const out = [i.fillName];
  if (i.settingsName && i.settingsName.is === 'value') out.push(i.settingsName.value);
  return out.filter(Boolean).map(fold).filter(Boolean);
}

/** Other listed items that match this one by any name. */
function matching(item, items) {
  const mine = new Set(namesOf(item));
  return items.filter((o) => o.key !== item.key && namesOf(o).some((n) => mine.has(n)));
}

const where = (i) => `${i.name} (${i.where})`;

/**
 * Whether Use may fill in a name for this item, checked against a list read AFTER the press:
 * { ok: true, text: '/name', confirm } or { ok: false, why }. key: the item the page showed. list: { items, complete }.
 */
function check(key, list) {
  const item = (list.items || []).find((i) => i.key === key);
  if (!item) return { ok: false, why: 'It is no longer in the list. Press Refresh.' };
  if (item.type !== 'skill' && item.type !== 'command') return { ok: false, why: 'Only a skill or a command has a name to fill in.' };
  if (item.problem) return { ok: false, why: item.problem };
  if (!FILLABLE.test(item.fillName || '')) return { ok: false, why: `"${String(item.fillName || '').slice(0, 120)}" cannot be filled in as a name: only letters, numbers, ".", "_", "-" and ":", with no spaces, up to 100 characters. Type it yourself if you want it.` };
  const same = matching(item, list.items);
  if (same.length) return { ok: false, why: `Another item has a matching name, so nothing was filled in: ${[item, ...same].map(where).join('; ')}. Type the name yourself if you want it.` };
  const unsure = !list.complete || list.items.some((i) => !i.settingsName || i.settingsName.is === 'unclear');
  const text = '/' + item.fillName;
  return { ok: true, text, confirm: [`Fill in ${text} in a new Claude tab?`, `From: ${item.where}`, WARN, ...(unsure ? [UNSURE] : [])].join('\n\n') };
}

/** P1: a saved prompt may not start (after spaces) with "/", "!" or "#", which change what the prompt box does. '' or why. */
function promptStart(text) {
  const c = String(text || '').replace(/^\s+/, '')[0];
  return c === '/' || c === '!' || c === '#'
    ? `It starts with "${c}", which makes Claude Code treat it as a ${c === '/' ? 'command' : c === '!' ? 'shell command' : 'special line'} instead of a message, so Tab Board will not send it. Copy it and paste it yourself if you mean that.`
    : '';
}

/**
 * LB4.4 (D12 rule 7): Use of a skill, command or prompt whose version is known to be pulled asks first. warnings: the
 * pull warnings saved on this computer (libpullwarn.js view().warnings; no network). An item matches a warning on a copy
 * in place by its key (a prompt from Global, 'g' + item id), or by its place (a skill's folder), the same way the Mine
 * row's warning is matched (libaddview.js laddFor). Returns the question to ask, or '' when nothing known is pulled.
 */
function pulledAsk(item, warnings) {
  const w = String((item && item.where) || '').toLowerCase();
  const hit = (warnings || []).find((x) => x && (x.kind === 'installed' || x.kind === 'edited')
    && ((x.key && x.key === item.key) || (!x.key && x.where && String(x.where).toLowerCase() === w)));
  if (!hit) return '';
  return `"${item.name}" ${hit.kind === 'edited' ? 'is your changed copy of' : 'came from'} a version that was pulled from Global: the Library approver stopped handing it out. Use it anyway?`;
}

module.exports = { check, matching, fold, promptStart, pulledAsk, FILLABLE, WARN, UNSURE };
