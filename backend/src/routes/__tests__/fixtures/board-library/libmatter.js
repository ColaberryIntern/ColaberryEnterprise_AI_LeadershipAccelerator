'use strict';
// The settings block ("front matter") at the top of a skill or command, read as plain text (LB1.1, CC-20261201-hn2n).
// Pure: no files, no VS Code. Nothing here is a YAML parser, and nothing in a block is ever acted on.
//
// frontMatter() is for showing a name and description, so it is forgiving.
// settingsName() is for comparing names before Use fills one in (D13), so it is strict. It accepts only a few simple
// ways to write a block. Anything else is "unclear", never "none", because Claude Code might find a name there.

const NONE = Object.freeze({ is: 'none' }), UNCLEAR = Object.freeze({ is: 'unclear' });

/** Single-line name and description from front matter, for showing. Anything else in there is ignored here. */
function frontMatter(text) {
  const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/), out = {};
  if (lines[0] !== '---') return out;
  for (const line of lines.slice(1)) {
    if (line === '---') return out;
    const m = line.match(/^(name|description):[ \t]*(.*)$/);
    if (!m || out[m[1]] !== undefined) continue;
    const v = m[2].trim(), q = v.match(/^(["'])(.*)\1$/);
    if (/^[|>&*!]/.test(v)) continue; // block text, anchors and tags are not a single-line value
    out[m[1]] = (q ? q[2] : v).slice(0, 1600);
  }
  return {}; // never closed: not front matter
}

/** Another field's value must end on its own line, unless it is block text or the field's lines below are indented. */
function closedOnItsLine(v) {
  if (v[0] === '"') return /^"(?:[^"\\]|\\.)*"\s*(?:\s#.*)?$/.test(v);
  if (v[0] === "'") return /^'(?:[^']|'')*'\s*(?:\s#.*)?$/.test(v);
  if (v[0] === '[') return /^\[[^[\]{}"'#]*(?:(?:"[^"\\]*"|'[^']*')[^[\]{}"'#]*)*\]\s*(?:\s#.*)?$/.test(v);
  return v[0] !== '{';
}

/** A name that means the same thing however the block is read: simple quotes around it, or a plain word or words. */
function simpleValue(v) {
  const q = v.match(/^"([^"\\]+)"$/) || v.match(/^'([^']+)'$/), value = q ? q[1] : v;
  if (value.length > 200 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value) || !value.trim()) return null;
  if (q) return value;
  if (!/^[\p{L}\p{N}_](?:[\p{L}\p{M}\p{N}_.:/ -]*[\p{L}\p{M}\p{N}_.-])?$/u.test(value) || /: /.test(value)) return null;
  // Words and numbers that YAML may turn into something other than text.
  if (/^(?:null|true|false|yes|no|on|off|y|n)$/i.test(value) || /^\d[\d_.,:etz +-]*$/i.test(value) || /^0[box][\da-f_]+$/i.test(value)) return null;
  return value;
}

/**
 * The name in the settings: { is: 'none' }, { is: 'value', value } or { is: 'unclear' }.
 * head: what readText() returned for the start of the file. A block that does not close in that part is unclear.
 */
function settingsName(head) {
  if (!head || typeof head.text !== 'string') return UNCLEAR;
  const text = head.text;
  // No block, even after skipping blank lines and hidden characters such as a byte-order mark.
  if (!/^[\s\p{Cc}\p{Cf}]*---/u.test(text)) return head.more && /^[\s\p{Cc}\p{Cf}-]*$/u.test(text) ? UNCLEAR : NONE;
  // Only "---" on the very first line starts a block. Anything close to it could be read either way.
  if (/\r(?!\n)|[\u0085\u2028\u2029]/.test(text)) return UNCLEAR;
  const lines = text.split(/\r?\n/);
  if (lines[0] !== '---') return UNCLEAR;
  let name = null, field = '', count = 0;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (line === '---') {
      // When the text was cut, the last line may be only part of a longer one, so it cannot end the block.
      if (head.more && i === lines.length - 1) return UNCLEAR;
      return count === 0 ? NONE : name === null ? UNCLEAR : { is: 'value', value: name };
    }
    if (/^\s*$/.test(line) || /^ *#/.test(line)) continue;
    if (/^ +\S/.test(line)) { // belongs to the field above it, if there is one
      if (!field || field === 'name') return UNCLEAR;
      continue;
    }
    if (/^- /.test(line) && field && field !== 'name') continue; // a list under a field does not have to be indented
    const m = line.match(/^([A-Za-z][A-Za-z0-9_-]*):(?: +(.*))?$/);
    if (!m) return UNCLEAR; // quoted fields, one-line maps, merges, tabs, "name :", "name:x", "----", "..." and others
    field = m[1];
    if (field !== 'name' && field.toLowerCase() === 'name') return UNCLEAR; // "Name:" might count as a name
    const v = (m[2] || '').trimEnd();
    if (field === 'name') {
      if (++count > 1) return UNCLEAR;
      name = simpleValue(v);
      if (name === null) return UNCLEAR;
    } else if (v && !closedOnItsLine(v)) return UNCLEAR;
  }
  return UNCLEAR; // never closed, or not complete in the part that was read
}

module.exports = { frontMatter, settingsName, UNCLEAR };
