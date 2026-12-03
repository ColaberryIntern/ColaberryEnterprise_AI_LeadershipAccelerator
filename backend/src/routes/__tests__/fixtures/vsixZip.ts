import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

/**
 * The committed Tab Board download, read the way the tests need it (LB3.4, CC-20261201-hn2n). Used by
 * boardDownloadRoutes.test.ts (the public download check), libraryParity.test.ts (the checker from the download against
 * the server's) and libraryEndToEnd.integration.test.ts (the board modules it drives match the download where both have them).
 *
 *   entries                 a minimal zip reader: central directory, stored or deflated entries
 *   committedDownload       backend/public/board: its manifest, the .vsix bytes and its entries
 *   publicDownloadProblems  why a public download must not be served: a skill other than brief-me, or Global content
 */

export interface ZipEntry { name: string; data: Buffer }

/** Minimal zip reader (central directory; stored or deflated). Throws on anything that is not a zip. */
export function entries(buf: Buffer): ZipEntry[] {
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('not a zip');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out: ZipEntry[] = [];
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
    const raw = buf.subarray(start, start + csize);
    out.push({ name, data: method === 8 ? zlib.inflateRawSync(raw) : raw });
    p += 46 + nlen + xlen + clen;
  }
  return out;
}

export const DOWNLOAD_DIR = path.resolve(__dirname, '../../../../public/board');

export interface Manifest { file: string; version: string; sha256: string; bytes: number; builtBy: string; session: string }

/** The committed download: manifest.json, the file it names, and that file's entries. */
export function committedDownload(): { manifest: Manifest; vsix: Buffer; files: ZipEntry[] } {
  const manifest = JSON.parse(fs.readFileSync(path.join(DOWNLOAD_DIR, 'manifest.json'), 'utf8')) as Manifest;
  const vsix = fs.readFileSync(path.join(DOWNLOAD_DIR, manifest.file));
  return { manifest, vsix, files: entries(vsix) };
}

/** The one skill the public download may carry (written for interns; package.py BUNDLED_SKILLS). */
export const ALLOWED_SKILL = 'extension/skills/brief-me/SKILL.md';

/** The Library page and everything only it uses: full build only until LB4 passes. The same list as checkInternVsix.js. */
export const LIBRARY_PAGE = /^extension\/lib(wire|view|prompts|ui|read|paths|matter|lock|use|share|shareprep|shareview|review|reviewpage|diff|decide|global|globalview)\.js$/;

/** A path that would hold Library or Global content: a Library or Global folder, a team- item, or the board's own Library files. */
const GLOBAL_PATH = /(^|\/)(library|global)(\/|$)|(^|\/)team-[^/]*(\/|$)|(^|\/)(prompts\.json|shares-pending\.json)$/i;
/** Text that only Library content carries: a share envelope (libraryHash.buildEnvelope), a team- skill's settings, an approved item. */
const GLOBAL_TEXT: Array<[RegExp, string]> = [
  [/\{"v":1,"type":"(skill|prompt)","name":/, 'a Library share envelope'],
  [/^name:\s*team-/m, 'a team- skill (a Library item)'],
  [/"approvedAt"\s*:\s*"\d{4}-/, 'an approved Library item'],
];

/**
 * Why a public download must not be served, [] when it may. Refuses any skill or command other than brief-me, the
 * Library page modules (share, review and browse Global), and anything that is Library or Global content.
 */
export function publicDownloadProblems(files: ZipEntry[]): string[] {
  const problems: string[] = [];
  for (const f of files) {
    const n = f.name;
    if (n !== ALLOWED_SKILL && (/(^|\/)(skills|commands)\//i.test(n) || /(^|\/)SKILL\.md$/i.test(n))) problems.push(`${n}: a skill or command other than brief-me`);
    if (LIBRARY_PAGE.test(n)) problems.push(`${n}: a Library page module`);
    if (GLOBAL_PATH.test(n)) problems.push(`${n}: a Library or Global path`);
    const text = f.data.toString('utf8');
    for (const [re, what] of GLOBAL_TEXT) if (re.test(text)) problems.push(`${n}: holds ${what}`);
  }
  return problems;
}
