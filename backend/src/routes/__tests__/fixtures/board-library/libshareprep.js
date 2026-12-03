'use strict';
// Preparing one item to share (LB3.1, CC-20261201-hn2n): the share copy, its envelope and hash, and the words the page
// shows. Pure: no files, no network, no VS Code. libshare.js reads the files and sends; this decides what is sent.
//
//   Share copy (load-time-risks.md, "Preparing a skill to share"; P4): the person's own files are never changed. A skill
//     gets "team-" in front of its name when it is missing, `disable-model-invocation: true` (added, or changed from
//     false), and loses `user-invocable: true`. Any other setting stops the share. A command is shared as a prompt:
//     only its text, as prompt.md; `description` and `argument-hint` are removed, and any other setting stops it. A
//     saved prompt is its text. Every change is listed for the preview.
//   C9: line endings become LF when the copy is made, before the preview, and the envelope is built exactly as the
//     server's libraryHash.buildEnvelope builds it (libsharetest.js compares the two on the same shares). The name is
//     trimmed here because the server trims it before it hashes.
//   Messages: every rule code and every Library error_class has its own sentence. None of them ever holds the text
//     that matched a rule, so a secret is never repeated back.
const crypto = require('crypto');
const RULES = require('./librules.json');

const LIMIT = { files: RULES.limits.files, bytes: RULES.limits.bytes };
const FIELDS = RULES.fields; // { skill: [...], prompt: [...] }, the same names the server accepts
const REQUIRED = { skill: ['description', 'howToUse', 'example', 'whyYouUseIt'], prompt: ['description', 'whyYouUseIt'] };
const LABELS = { description: 'Description', howToUse: 'How to use it', example: 'Example', whyYouUseIt: 'Why you use it', expectedOutput: 'Expected output' };

const lf = (s) => String(s).replace(/\r\n?/g, '\n');
const byCode = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const kb = (n) => (n < 1024 ? n + ' B' : Math.round(n / 1024) + ' KB');

/** The server's envelope (libraryHash.ts), line for line: v, type, name, fields sorted by name, files sorted by path. */
function buildEnvelope(share) {
  const fields = {};
  for (const k of Object.keys(share.fields || {}).sort(byCode)) fields[k] = lf(share.fields[k]);
  const files = [...(share.files || [])].map((f) => ({ path: lf(f.path), text: lf(f.text) })).sort((a, b) => byCode(a.path, b.path));
  return JSON.stringify({ v: 1, type: share.type, name: lf(share.name), fields, files: files.map((f) => ({ path: f.path, text: f.text })) });
}
const sha256Hex = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');

/** The type a share has: a skill stays a skill; a command or a saved prompt is a prompt (P4). */
const shareType = (item) => (item.type === 'skill' ? 'skill' : 'prompt');

/**
 * Why an item cannot be shared, from what the list already knows, or '' when it may be tried. The full check still runs
 * on the share copy; this only keeps a Share button off items that can never pass.
 */
function cannotShare(item) {
  if (!item) return 'It is no longer in the list.';
  if (item.problem) return 'It could not be read, so it cannot be shared.';
  if (item.hasScripts === true) return 'It has scripts. Only .md, .txt and .json files can be shared.';
  const files = Array.isArray(item.files) ? item.files.length : 1;
  if (files > LIMIT.files) return `It has ${files} files. A share holds at most ${LIMIT.files}.`;
  const size = item.type === 'prompt' && typeof item.text === 'string' ? Buffer.byteLength(item.text) : Number(item.bytes) || 0;
  if (size > LIMIT.bytes) return `It is ${kb(size)}. A share holds at most 256 KB.`;
  return '';
}

/** Reads a settings block: { lines, end } (end = index of the closing ---), or { stop } when it cannot be read safely. */
function block(text) {
  const lines = text.split('\n');
  if (lines[0] !== '---') return { lines, end: -1, none: true };
  const end = lines.indexOf('---', 1);
  if (end === -1) return { stop: 'The settings block at the top does not close, so the share copy cannot be made.' };
  for (let n = 1; n < end; n++) {
    if (lines[n] !== '' && !/^[A-Za-z][A-Za-z0-9_-]{0,63}:(?: .*)?$/.test(lines[n])) return { stop: `Line ${n + 1} of the settings block is not one simple setting, so the share copy cannot be made.` };
  }
  return { lines, end };
}
const keyOf = (line) => line.slice(0, line.indexOf(':'));
const valueOf = (line) => { const v = line.slice(line.indexOf(':') + 1).trim(); const q = v.match(/^(["'])(.*)\1$/); return q ? q[2] : v; };

/** The share copy of SKILL.md: { text, name, changes } or { stop }. folder: the skill's folder name. */
function prepSkillText(raw, folder) {
  const name = folder.startsWith('team-') ? folder : 'team-' + folder, changes = [];
  if (name !== folder) changes.push({ file: 'name', what: `The share is named ${name}: "team-" is added in front of the folder name, so it cannot replace a built-in command.` });
  const text = lf(raw), b = block(text);
  if (b.stop) return { stop: b.stop };
  if (b.none) {
    changes.push({ file: 'SKILL.md', what: `A settings block is added at the top: name: ${name} and disable-model-invocation: true.` });
    return { text: `---\nname: ${name}\ndisable-model-invocation: true\n---\n` + text, name, changes };
  }
  const out = [], seen = new Set();
  for (let n = 1; n < b.end; n++) {
    const line = b.lines[n];
    if (line === '') { out.push(line); continue; }
    const key = keyOf(line), v = valueOf(line);
    if (seen.has(key)) return { stop: `The setting "${key}" appears twice in SKILL.md, so the share copy cannot be made.` };
    seen.add(key);
    if (key === 'name') {
      if (v !== folder && v !== name) return { stop: `The name in SKILL.md is not the folder name (${folder}). Make them the same, then share.` };
      if (line !== `name: ${name}`) changes.push({ file: 'SKILL.md', what: `name becomes ${name}.` });
      out.push(`name: ${name}`);
    } else if (key === 'description') out.push(line);
    else if (key === 'disable-model-invocation') {
      if (v === 'false') changes.push({ file: 'SKILL.md', what: 'disable-model-invocation changes from false to true, so Claude never starts it by itself.' });
      else if (v !== 'true') return { stop: 'disable-model-invocation must be true or false.' };
      out.push('disable-model-invocation: true');
    } else if (key === 'user-invocable') {
      if (v !== 'true') return { stop: 'user-invocable: false cannot be shared: a shared skill is always one a person starts.' };
      changes.push({ file: 'SKILL.md', what: 'user-invocable: true is removed (it is the default).' });
    } else return { stop: `The setting "${key}" cannot be shared. Only name, description and disable-model-invocation can.` };
  }
  if (!seen.has('name')) { out.unshift(`name: ${name}`); changes.push({ file: 'SKILL.md', what: `name: ${name} is added.` }); }
  if (!seen.has('disable-model-invocation')) { out.push('disable-model-invocation: true'); changes.push({ file: 'SKILL.md', what: 'disable-model-invocation: true is added, so Claude never starts it by itself.' }); }
  return { text: ['---', ...out, ...b.lines.slice(b.end)].join('\n'), name, changes };
}

/** A command shared as a prompt (P4): { text, description, changes } or { stop }. */
function prepCommandText(raw) {
  const text = lf(raw), b = block(text);
  if (b.stop) return { stop: b.stop };
  if (b.none) return { text, description: '', changes: [] };
  const changes = [];
  let description = '';
  for (let n = 1; n < b.end; n++) {
    const line = b.lines[n];
    if (line === '') continue;
    const key = keyOf(line);
    if (key !== 'description' && key !== 'argument-hint') return { stop: `The setting "${key}" cannot be shared. A command is shared as a prompt, which may only have description and argument-hint, and both are removed.` };
    if (key === 'description') description = valueOf(line);
    changes.push({ file: 'prompt.md', what: `The setting "${key}" is removed: a shared prompt has no settings.` });
  }
  changes.push({ file: 'prompt.md', what: 'The command is shared as a prompt: only its text, without the settings block at the top.' });
  return { text: b.lines.slice(b.end + 1).join('\n'), description, changes };
}

/**
 * The share copy of one item: { type, name, files, changes, description } or { stop }. files: what libread.readFiles
 * returned (skills and commands), or null for a saved prompt (item.text). Nothing here changes the person's files.
 */
function prepareCopy(item, files) {
  const type = shareType(item);
  if (item.source === 'saved') {
    const crlf = /\r/.test(item.text);
    return { type, name: String(item.name).trim(), files: [{ path: 'prompt.md', text: lf(item.text) }], description: '',
      changes: crlf ? [{ file: 'prompt.md', what: 'Line endings become LF.' }] : [] };
  }
  const bad = (files || []).find((f) => f.problem || f.more || typeof f.text !== 'string');
  if (!files || !files.length) return { stop: 'Its files could not be read. Press Refresh and try again.' };
  if (bad) return { stop: bad.more ? `${bad.path} is larger than 256 KB, so it cannot be shared.` : `${bad.path}: ${bad.problem || 'it could not be read.'}` };
  const crlf = files.filter((f) => /\r/.test(f.text)).map((f) => ({ file: item.type === 'skill' ? f.path : 'prompt.md', what: 'Line endings become LF.' }));
  if (item.type === 'command') {
    const c = prepCommandText(files[0].text);
    return c.stop ? c : { type, name: String(item.name).trim(), files: [{ path: 'prompt.md', text: c.text }], description: c.description, changes: [...c.changes, ...crlf] };
  }
  const main = files.find((f) => f.path === 'SKILL.md');
  if (!main) return { stop: 'SKILL.md could not be read.' };
  const s = prepSkillText(main.text, String(item.fillName || item.name));
  if (s.stop) return s;
  const copy = files.map((f) => ({ path: f.path, text: f.path === 'SKILL.md' ? s.text : lf(f.text) }));
  return { type, name: s.name, files: copy, description: String(item.description || ''), changes: [...s.changes, ...crlf] };
}

/** The form's fields as they will be sent: known names only, LF line endings, empty ones left out. { fields, missing }. */
function formFields(type, given) {
  const fields = {}, missing = [];
  for (const k of FIELDS[type]) {
    const v = given && typeof given[k] === 'string' ? lf(given[k]) : '';
    if (v.trim()) fields[k] = v;
    else if (REQUIRED[type].includes(k)) missing.push(LABELS[k]);
  }
  return { fields, missing };
}

const RULE_TEXT = {
  load_command: 'runs a command when it loads (! followed by a backtick)', load_command_block: 'has a code block that runs when it loads',
  path_variable: 'uses a ${CLAUDE_...} path variable', file_reference: 'names a file or session with @', file_type: 'is not a plain .md, .txt or .json text file',
  hidden_character: 'has hidden or control characters', argument_placeholder: 'has an argument placeholder such as $ARGUMENTS', skill_mention: 'names a skill with /',
  skill_permission: 'gives permission to run a skill or command with /name', email: 'has an email address', personal_path: 'has a personal folder path',
  server_address: 'has a server address', repo_link: 'has a link to a private repository', basecamp_id: 'has a Basecamp project id',
  field_not_allowed: 'has a setting that cannot be shared', field_unknown: 'has a form field the Library does not know', must_be_manual: 'must have disable-model-invocation: true',
  name_format: 'name is not allowed (team- then lower-case letters, numbers and dashes, at most 64 characters)', name_mismatch: 'name in SKILL.md is not the share name',
  name_prefix: 'name must start with team-', name_reserved: 'name is reserved', one_skill_file: 'must have exactly one SKILL.md, at the top', path_duplicate: 'has two files with the same name',
  path_invalid: 'has a file path that is not allowed', path_lookalike: 'has a file path with characters that look like others', path_reserved: 'has a reserved device name in a path',
  reserved_path: 'has a hidden or reserved file or folder', prompt_empty: 'is empty', prompt_one_file: 'must be one file, prompt.md', prompt_start: 'starts with /, ! or #',
  settings_not_allowed: 'has a settings block, which a prompt cannot have', settings_unreadable: 'has a settings block that cannot be read safely', description_length: 'description is over 300 characters',
  too_large: 'is too large (a share holds at most 256 KB, and a field 16 KB)', too_many_files: 'has more than 20 files', type_unknown: 'is not a skill or a prompt', link: 'is a link to another place',
  findings_cut: 'had more findings than can be listed', check_failed: 'could not be checked, so it is refused',
};
/** One finding in words: where, and which rule. Never the text that matched. */
function findingText(f) {
  const rule = f.rule.startsWith('secret_') ? 'has what looks like a password, key or token' : RULE_TEXT[f.rule] || f.rule;
  const where = f.file === 'name' ? 'The name' : f.file.startsWith('field:') ? (LABELS[f.file.slice(6)] || 'A field') : f.file || 'The share';
  return `${where}${f.line ? ', line ' + f.line : ''}: ${rule}.`;
}

const CENTRAL = (iso) => { try { return new Date(iso).toLocaleString('en-US', { timeZone: 'America/Chicago', weekday: 'short', hour: 'numeric', minute: '2-digit' }) + ' Central'; } catch { return 'tomorrow'; } };
/** What the person reads after an error. Each Library error_class has its own sentence (C10). */
function errorText(e) {
  const d = (e && e.detail) || {};
  const byClass = {
    Invalid: 'Enterprise said this share is not complete or not valid. Nothing was saved.',
    TooLarge: 'This share is too large to send. Nothing was saved.',
    ShareBlocked: 'Enterprise\'s own safety check found something that cannot be shared. Nothing was saved.',
    NotFound: 'The Library item this would update was not found, or it is not shared with you. Nothing was saved.',
    NotAllowed: 'The Library does not allow you to do that.', OwnShare: 'Nobody can decide their own share.',
    IdentityUnclear: 'Enterprise could not confirm which emails are yours, so nothing changed. Ask Ali.',
    LibraryClosed: 'The shared Library is not open to you yet.',
    IdempotencyConflict: 'This send\'s key was already used for different content. Preview it again, then send.',
    NameTaken: 'That name is already used in the Library.', NotWaiting: 'This share is no longer waiting, so it cannot be taken back.',
    DailyLimit: `You have shared ${d.limit || 5} items today, the most for one day. You can share again after ${d.resetsAt ? CENTRAL(d.resetsAt) : 'midnight Central'}.`,
    LibraryUnavailable: 'The Library is not available just now. Nothing was saved. The rest of the board still works.',
    LibraryBusy: 'The Library is busy. Nothing was saved. Try again in a minute.',
    LibraryFailed: 'The Library could not do that just now. Nothing was saved. Try again in a minute.',
    ContentChanged: 'The content changed, so nothing was decided.', LiveVersionChanged: 'Another version went live, so nothing was decided.',
    InstallConflict: 'Enterprise already has a different change with that number. Tab Board numbers it again at the next check.', // LB4.1 (D11)
    NotPullable: 'That version is not one that can be pulled now (it is not approved, or it was already pulled). Nothing changed.', // LB4.4
  };
  if (e && e.serverClass && byClass[e.serverClass]) return byClass[e.serverClass];
  const cls = e && e.errorClass;
  if (cls === 'AuthError') return 'You are signed out of Enterprise. Sign in on the Enterprise page, then try again.';
  if (cls === 'ForbiddenError') return 'Enterprise did not allow that. You are still signed in.';
  if (cls === 'TimeoutError') return 'Enterprise did not answer in time.';
  if (cls === 'UpstreamUnavailable') return 'Enterprise could not be reached. Check your connection.';
  if (cls === 'RateLimitError') return 'Enterprise asked the board to slow down. Try again in a minute.';
  return 'Enterprise refused it (' + String((e && e.status) || 'no answer') + ').';
}

/**
 * Whether an error means the server's answer is known (so a pending send can be forgotten). An answer with a Library
 * error_class, or a 4xx, means nothing was saved. A timeout, no connection, or a 5xx without a Library error_class (a
 * proxy in between) leaves it unknown: it may have been saved.
 */
const outcomeKnown = (e) => !!(e && (e.status ? e.serverClass || (e.status >= 400 && e.status < 500)
  : e.errorClass === 'AuthError' || e.errorClass === 'ValidationError')); // no status: refused on this computer, so nothing left it

/**
 * The share in "My shares" that a pending send made, or null. My shares carries neither the key nor the hash, so it is
 * matched by type and name, sent no earlier than 2 minutes before the send (the server's clock may differ from this
 * computer's), newest first. 1.45.0: a share that cannot be this send is left out, so a look-up never settles a send on
 * an older share: one taken back (withdrawn) that was sent before this send began, and one decided before it began (a
 * share this send made cannot be decided before it was sent). A share left out only keeps the send pending; Try again
 * reuses its key, so it can never make two shares.
 */
function findSent(mine, p) {
  const at = Number(p.at), from = at - 2 * 60e3, t = (x) => Date.parse(x || '');
  const older = (s) => (s.status === 'withdrawn' && t(s.submittedAt) < at) || (s.decidedAt && t(s.decidedAt) < at);
  return (mine || []).filter((s) => s.type === p.type && s.name === p.name && t(s.submittedAt) >= from && !older(s))
    .sort((a, b) => t(b.submittedAt) - t(a.submittedAt))[0] || null;
}

module.exports = { buildEnvelope, sha256Hex, shareType, cannotShare, prepareCopy, formFields, findingText, errorText, outcomeKnown, findSent, LABELS };
