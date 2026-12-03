'use strict';
// The "name taken" choices and Remove, for Add to mine (LB4.1, CC-20261201-hn2n; D12 rule 4, L15, L16). Split from
// libadd.js so each function stays small. Every function takes the adder's context c:
//   { st, say, put, refused, account, ui, claudeDir, prompts, records, installer, gp, report }.
//   Compare shows what differs and changes nothing. Keep mine changes nothing. Use a different name changes only the
//   folder and the SKILL.md name line. Replace always asks first, and asks again, separately, when what is there is the
//   person's own work or a changed copy. Remove moves the whole folder (or keeps the prompt's text) as a backup, and asks
//   again, separately, when it was changed. Nothing here deletes, runs a file or opens a tab.
// Failure: every refusal goes to c.refused, which leaves the files as they were and says why in the panel.
const path = require('path');
const { prepare } = require('./libinstall');
const { compare } = require('./libcompare');

const backupsOf = (c) => path.join(c.claudeDir, 'tab-board', 'library');

/** A choice in the "name taken" panel: 'compare' | 'keep' | 'rename' | 'replace'. */
async function pick(c, choice) {
  const p = c.st.pending;
  if (!p || c.st.busy) return;
  c.st.busy = true;
  try {
    const acct = await c.account();
    if (choice === 'keep') { c.st.pending = null; return c.say('Kept yours. Nothing changed.'); }
    if (choice === 'compare') { p.compare = compare(p, { claudeDir: c.claudeDir, prompts: c.prompts }); return c.say(''); }
    if (choice === 'rename') return await rename(c, p, acct);
    if (choice === 'replace') return await replaceIt(c, p, acct);
  } catch (e) { c.refused(e, null); } finally { c.st.busy = false; c.onChange(); }
}

async function rename(c, p, acct) {
  const skill = p.dl.type === 'skill';
  const name = await c.ui.ask({ title: 'Use a different name', prompt: skill ? 'A new folder name starting with team- (lower-case letters, numbers and dashes). Only the folder and the name line in SKILL.md change.' : 'A new name for this saved prompt.',
    value: skill ? JSON.parse(p.dl.envelope).name + '-2' : p.taken.name + ' (Global)',
    validate: (v) => { if (!skill) return String(v || '').trim() ? '' : 'Type a name.'; try { prepare({ envelope: p.dl.envelope, sha256: p.dl.sha256, name: v }); return ''; } catch (e) { return e.message; } } });
  if (!name) return;
  await c.put(p.dl, acct, { name: String(name).trim() });
  if (skill && !c.st.problem) c.say(c.st.notice + ' It has its own name on this computer: /' + String(name).trim() + '. Open conversations keep the text they already read.');
}

async function replaceIt(c, p, acct) {
  const where = p.taken.path || 'your saved prompts';
  if (!(await c.ui.confirm(`Replace "${p.taken.name}" with the version from Global?\n\nThe one there now is moved to backups in ${backupsOf(c)}. Nothing is deleted.`, 'Replace'))) return;
  if (p.dl.type === 'prompt') {
    if (p.taken.by !== 'own') return c.say('', 'That name is used by another prompt from Global. Use a different name instead.');
    if (!(await c.ui.confirm(`"${p.taken.name}" is your own prompt. Replace it anyway?\n\nYour text is kept as this item's earlier version.`, 'Replace my prompt'))) return;
    return c.put(p.dl, acct, { replace: { ownId: p.taken.ownId } });
  }
  const rec = Object.values(c.records.load().items).find((r) => r.folder && r.folder.toLowerCase() === where.toLowerCase());
  const kind = c.installer.kindOf(where, rec);
  if (kind !== 'exact' && !(await c.ui.confirm(kind === 'edited' ? `You changed "${p.taken.name}". Replace it anyway?\n\nYour changed copy is kept in backups.`
    : `"${p.taken.name}" is your own work, not a Library version. Replace it anyway?\n\nIt is kept in backups, exactly as it is.`, 'Replace it anyway'))) return;
  return c.put(p.dl, acct, { replace: [kind] });
}

async function removePrompt(c, itemId, acct) {
  const e = c.gp && c.gp.list().find((x) => x.itemId === itemId);
  if (!e || !(await c.ui.confirm(`Remove "${e.name}" from your saved prompts?\n\nIts text is kept as a backup on this computer. Nothing is deleted.`, 'Remove'))) return;
  const changed = c.gp.edited(e);
  if (changed && !(await c.ui.confirm(`You changed "${e.name}". Remove it anyway?\n\nYour changed text is kept as a backup.`, 'Remove my changes too'))) return;
  await c.gp.remove(itemId, { account: acct, allowEdited: changed });
  c.report(); c.say(`"${e.name}" was removed. Its text is kept as a backup.`);
}

/** Remove one Library item from Mine. lib: { kind: 'skill' | 'prompt', itemId }. */
async function removeLib(c, lib, ID) {
  if (c.st.busy || !lib || !ID.test(lib.itemId)) return;
  c.st.busy = true;
  try {
    const acct = await c.account();
    if (lib.kind === 'prompt') return await removePrompt(c, lib.itemId, acct);
    const rec = c.records.load().items[lib.itemId];
    if (!rec || !rec.folder) return;
    if (!(await c.ui.confirm(`Remove "${rec.name}" from your skills folder?\n\nThe whole folder moves to backups in ${backupsOf(c)}. Nothing is deleted.`, 'Remove'))) return;
    const kind = c.installer.kindOf(rec.folder, rec);
    if (kind !== 'exact' && !(await c.ui.confirm(`You changed or added files in "${rec.name}". Remove it anyway?\n\nEverything in it moves to backups, your changes too.`, 'Remove with my changes'))) return;
    const r = await c.installer.remove({ itemId: lib.itemId, account: acct }, kind === 'exact' ? [] : [kind]);
    c.report(); if (c.updates) c.updates.soon(); c.say(r.already ? `"${rec.name}" was already gone.` : `"${rec.name}" was moved to backups: ${r.backup}`);
  } catch (e) { c.refused(e, null); } finally { c.st.busy = false; c.onChange(); }
}

module.exports = { pick, removeLib };
