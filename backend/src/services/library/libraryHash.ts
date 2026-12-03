import crypto from 'crypto';
import type { ShareInput } from './libraryTypes';

/**
 * The share envelope (C9, LB2.1, CC-20261201-hn2n): ONE text holding the type, the name, every form field and every file, so
 * nothing a reviewer reads can change without its sha256 changing. The board builds the same text the same way (LB2.2 shares
 * this exact routine), and the server stores the text exactly as hashed.
 *
 *   - Line endings become LF in every field and file, before anything else.
 *   - Keys are written in a fixed order: v, type, name, fields, files. Fields are sorted by name and files by path, both by
 *     character code (never by language rules, which differ between computers).
 *   - JSON.stringify with no spacing, so the bytes are the same everywhere.
 * Pure: no I/O.
 */

const lf = (s: string): string => String(s).replace(/\r\n?/g, '\n');
const byCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function buildEnvelope(share: ShareInput): string {
  const fields: Record<string, string> = {};
  for (const k of Object.keys(share.fields || {}).sort(byCode)) fields[k] = lf(share.fields[k]);
  const files = [...(share.files || [])].map((f) => ({ path: lf(f.path), text: lf(f.text) })).sort((a, b) => byCode(a.path, b.path));
  return JSON.stringify({ v: 1, type: share.type, name: lf(share.name), fields, files: files.map((f) => ({ path: f.path, text: f.text })) });
}

export function sha256Hex(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}
