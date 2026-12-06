import fs from 'fs';
import os from 'os';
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

/**
 * The Library page and everything only it uses: full build only until LB4 passes. Character for character the same
 * pattern as LIBRARY_PAGE in the board's checkInternVsix.js: boardDownloadRoutes.test.ts reads the board's file (when
 * this machine has the board) and fails when the two differ. edit: 1.45.0; add*, install*, record, globalprompts, compare: LB4.1;
 * pullwarn: LB4.1 attempt 2 (the local pull warning, 1.46.1); update, updateview: LB4.2 (Tab Board 1.47.0);
 * pull, pullview: LB4.4 (the approver's Pull, Tab Board 1.48.0).
 */
export const LIBRARY_PAGE = /^extension\/lib(wire|view|prompts|ui|read|paths|matter|lock|use|share|shareprep|shareview|review|reviewpage|diff|decide|global|globalview|edit|add|addview|addchoices|install|installstate|installfs|installrecover|record|globalprompts|compare|pullwarn|update|updateview|pull|pullview)\.js$/;

/**
 * SW1.3 (CC-20261205-sch1, Tab Board 1.68.0): the staff build carries the Student side (the Work | Student switch), and the
 * student Library uses these helpers. They already ship to every student in the public School build, so the staff download
 * may carry them ONLY when the committed School build carries them too (schoolSharedIn). The same list as SCHOOL_SHARED
 * in the board's checkInternVsix.js. The staff Library PAGE (libwire, libview, libui, libreview, ...) is still refused.
 */
export const SCHOOL_SHARED = ['libinstall', 'libinstallfs', 'libinstallrecover', 'libinstallstate', 'liblock', 'libmatter', 'libpaths', 'libread', 'librecord', 'libshareprep'];

/** The SCHOOL_SHARED files that a School build's entries actually contain: the only Library helpers a staff download may carry. */
export function schoolSharedIn(schoolFiles: ZipEntry[]): Set<string> {
  const names = new Set(schoolFiles.map((f) => f.name));
  return new Set(SCHOOL_SHARED.map((m) => `extension/${m}.js`).filter((n) => names.has(n)));
}

/** Where the board's checkInternVsix.js is: TAB_BOARD_DIR, else the installed board under ~/.claude. null when absent (CI). */
export function boardInternCheckPath(): string | null {
  const dir = process.env.TAB_BOARD_DIR || path.join(os.homedir(), '.claude', 'tab-board');
  const p = path.join(dir, 'checkInternVsix.js');
  return fs.existsSync(p) ? p : null;
}

/** The LIBRARY_PAGE regex literal from checkInternVsix.js's source, or null when the file declares none. */
export function boardLibraryPagePattern(source: string): string | null {
  const m = /^const LIBRARY_PAGE = (\/.+\/[a-z]*);/m.exec(source);
  return m ? m[1] : null;
}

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
export function publicDownloadProblems(files: ZipEntry[], schoolShared: Set<string> = new Set()): string[] {
  const problems: string[] = [];
  for (const f of files) {
    const n = f.name;
    if (n !== ALLOWED_SKILL && (/(^|\/)(skills|commands)\//i.test(n) || /(^|\/)SKILL\.md$/i.test(n))) problems.push(`${n}: a skill or command other than brief-me`);
    const shared = schoolShared.has(n) && SCHOOL_SHARED.includes(n.replace(/^extension\/|\.js$/g, '')); // never wider than the list
    if (LIBRARY_PAGE.test(n) && !shared) problems.push(`${n}: a Library page module`);
    if (GLOBAL_PATH.test(n)) problems.push(`${n}: a Library or Global path`);
    const text = f.data.toString('utf8');
    for (const [re, what] of GLOBAL_TEXT) if (re.test(text)) problems.push(`${n}: holds ${what}`);
  }
  return problems;
}
