'use strict';
// The file checks Add to mine relies on (LB4.1, CC-20261201-hn2n; execution contract C13 and T2). Used by libinstall.js
// and libinstallrecover.js. Nothing here executes a file or follows a link: files are only read, written and renamed.
//
//   rename(from, to)     checkChain both ends, a hook point, checkChain again, then lock.own() (D12 rule 6, every
//                        platform), and only then the rename.
//   checkChain(target)   right before EACH rename: every folder from the Claude folder down to the target is a real
//                        folder (not a link or junction), the parent's real path is exactly where it should be, the
//                        target itself is not a link, and on Windows the path is at most 259 characters (no long paths).
//   mkdirChecked(dir)    makes a folder one level at a time, checking each level before going into it, so nothing is
//                        ever created through a link.
//   taken(name)          the entry in the skills folder with this name, ignoring case (Windows and Mac folders do).
//   stage(prep)          writes the new folder under <Claude folder>/tab-board/library/staging/<random>, then checks it
//                        file by file against the approved hashes. Any failure removes only that folder.
//   kindOf(folder, rec)  'exact' (what Tab Board put there), 'edited' (the person changed or added files) or 'own'.
//   backupKind(b)        the same three, for a backup (LB4.2 Restore).
// Failure: every check throws an InstallError with a reason code (why) and a plain sentence; nothing is retried here.
const path = require('path');
const crypto = require('crypto');
const { places } = require('./librecord');
const { treeOf } = require('./libinstallstate');

const WIN_MAX = 259;
const PART = /^[A-Za-z0-9._-]{1,100}$/;
class InstallError extends Error { constructor(why, msg) { super(msg); this.why = why; } }
const sorted = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
const LINK = 'A folder on the way is a link, so nothing was written.';
const LEFT = 'A path left the Claude folder, so nothing was written.';

const LOST = 'The Library lock was lost (another window unlocked it), so nothing more was changed. Tab Board finishes or undoes it at the next check.';

/** own(): lock.own() of the Library lock the caller holds. It is required: without it every rename and save refuses. */
function createGuard({ claudeDir, io, platform, hooks, own = () => false }) {
  const P = places(claudeDir), skills = path.join(claudeDir, 'skills'), WIN = platform === 'win32';
  /** D12 rule 6, on every platform: right before each rename and save, this window must still own the lock. */
  const mustOwn = () => { if (!own()) throw new InstallError('lock', LOST); };
  const same = (a, b) => (WIN ? a.toLowerCase() === b.toLowerCase() : a === b);
  const idOf = (p) => { try { const s = io.lstatSync(p, { bigint: true }); return `${s.dev}:${s.ino}`; } catch (e) { return e.code === 'ENOENT' ? null : 'error'; } };
  const inside = (p) => { const rel = path.relative(claudeDir, p); if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new InstallError('path', LEFT); return rel.split(path.sep); };

  function checkChain(target) {
    if (WIN && target.length > WIN_MAX) throw new InstallError('long', 'The path is too long for Windows, so nothing was written.');
    const parts = inside(target);
    let cur = claudeDir;
    for (const part of parts.slice(0, -1)) {
      cur = path.join(cur, part);
      const st = io.lstatSync(cur);
      if (st.isSymbolicLink() || !st.isDirectory()) throw new InstallError('link', LINK);
    }
    const want = path.join(io.realpathSync.native(claudeDir), ...parts.slice(0, -1));
    if (!same(io.realpathSync.native(path.dirname(target)), want)) throw new InstallError('link', 'A folder on the way leads somewhere else, so nothing was written.');
    try { if (io.lstatSync(target).isSymbolicLink()) throw new InstallError('link', 'The destination is a link, so nothing was written.'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  async function rename(from, to) { checkChain(from); checkChain(to); await hooks.at('rename:' + path.basename(path.dirname(to))); checkChain(from); checkChain(to); mustOwn(); io.renameSync(from, to); }
  function mkdirChecked(dir) {
    let cur = claudeDir;
    for (const part of inside(dir)) {
      cur = path.join(cur, part);
      let st;
      try { st = io.lstatSync(cur); } catch (e) { if (e.code !== 'ENOENT') throw e; io.mkdirSync(cur); st = io.lstatSync(cur); }
      if (st.isSymbolicLink() || !st.isDirectory()) throw new InstallError('link', LINK);
    }
    checkChain(path.join(dir, 'x'));
  }
  function taken(name) {
    let names = [];
    try { names = io.readdirSync(skills); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    const hit = names.find((n) => n.toLowerCase() === name.toLowerCase());
    return hit ? { path: path.join(skills, hit), name: hit } : null;
  }
  async function stage(prep) {
    mkdirChecked(P.staging);
    const dir = path.join(P.staging, crypto.randomBytes(8).toString('hex'));
    io.mkdirSync(dir);
    try {
      for (const f of prep.files) {
        const parts = f.path.split('/'), file = path.join(dir, ...parts);
        if (!file.startsWith(dir + path.sep) || !parts.every((p) => PART.test(p) && !/^\.+$/.test(p))) throw new InstallError('path', 'A file path left the folder, so nothing was written.');
        for (let i = 1; i < parts.length; i++) { const d = path.join(dir, ...parts.slice(0, i)); if (idOf(d) === null) io.mkdirSync(d); }
        checkChain(file);
        const h = io.openSync(file, 'wx');
        try { io.writeSync(h, f.text); io.fsyncSync(h); } finally { io.closeSync(h); }
        await hooks.at('staged-file');
      }
      const tree = treeOf(io, dir);
      if (!tree.ok || JSON.stringify(tree.files) !== JSON.stringify(sorted(prep.fileShas))) throw new InstallError('hash', 'What was written does not match the approved version, so nothing was put in place.');
      return dir;
    } catch (e) { try { io.rmSync(dir, { recursive: true, force: true }); } catch (x) { console.error('[tab-board] staging cleanup failed', x && x.code); } throw e; }
  }
  function kindOf(folder, rec) {
    if (!rec || !rec.folder || !same(rec.folder, folder) || !rec.files) return 'own';
    const t = treeOf(io, folder);
    if (!t.ok) return 'own';
    return JSON.stringify(t.files) === JSON.stringify(sorted(rec.files)) ? 'exact' : 'edited';
  }
  /** True when both folders are on one drive (a rename never copies). */
  const oneDrive = (...ps) => ps.every((p) => io.statSync(p).dev === io.statSync(skills).dev);
  /**
   * D3 (LB4.2): what a backup holds NOW. 'exact' only when it was an unchanged Library copy and every file still matches
   * that version; a copy that changed (in place or in backups) is 'edited' when it came from a version, else 'own'.
   */
  function backupKind(b) {
    if (b.kind === 'exact' && b.files) {
      const t = treeOf(io, b.path);
      if (t.ok && JSON.stringify(t.files) === JSON.stringify(sorted(b.files))) return 'exact';
    }
    return b.versionId && b.kind !== 'own' ? 'edited' : 'own';
  }
  return { P, skills, same, idOf, checkChain, rename, mkdirChecked, taken, stage, kindOf, backupKind, oneDrive, mustOwn };
}

module.exports = { createGuard, InstallError, WIN_MAX, PART };
