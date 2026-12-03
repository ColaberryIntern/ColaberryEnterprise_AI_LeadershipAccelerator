'use strict';
// One lock for every Library file change (D12 rule 6; LB1.3, CC-20261201-hn2n), across every VS Code window on this
// computer that uses the same Claude folder. Saved prompts use it now; installs, recovery and the device id later.
//   Windows: a named pipe. Its name is a hash of the Claude folder's real path (fs.realpathSync.native, lower case), so
//     every spelling of that folder gives the same name. Only one process can create it, and Windows frees it when that
//     process ends, so a crash cannot leave it locked. The server closes every connection and reads nothing.
//   Mac and Linux: a lock file that can only be created if it is not there, holding a random code. It is never taken
//     over automatically. After WAIT_MS busy, the caller may offer Unlock, which removes it only if it has not changed.
//   The process id is never used to decide anything: another program can get the same id.
// The pipe is a lock, not access control: another program could hold it, and then the board only says it is busy.
// Not supported: one Claude folder used from more than one computer, or from both Windows and WSL. Network paths are
// refused when they can be detected (\\server\share, \\?\UNC\..., \\wsl$ and \\wsl.localhost).
// Failure: busy for WAIT_MS gives { ok: false, why: 'busy' } and changes nothing. Nothing here retries after that.
const net = require('net');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const WAIT_MS = 10000, POLL_MS = 100;
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** True for a path on another computer, or inside WSL, when that can be seen from the path itself. */
function networkPath(p) {
  const s = String(p || '').replace(/\//g, '\\');
  if (/^\\\\\?\\UNC\\/i.test(s)) return true;
  if (/^\\\\(wsl\$|wsl\.localhost)\\/i.test(s)) return true;
  return /^\\\\[^\\?.]/.test(s); // \\server\share (not \\?\ or \\.\)
}

/** The pipe name for one Claude folder: the same for every path that leads to it. */
function pipeName(claudeDir) {
  return '\\\\.\\pipe\\tab-board-library-' + sha(fs.realpathSync.native(claudeDir).toLowerCase()).slice(0, 40);
}

function createLock({ claudeDir, platform = process.platform, waitMs = WAIT_MS, pollMs = POLL_MS } = {}) {
  const dir = path.join(claudeDir, 'tab-board', 'library'), file = path.join(dir, '.lock');
  let held = null; // Windows: the server. Others: our code.

  async function tryPipe() {
    const server = net.createServer((s) => s.destroy());
    return new Promise((resolve, reject) => {
      server.once('error', (e) => (e.code === 'EADDRINUSE' || e.code === 'EACCES' ? resolve(null) : reject(e)));
      server.listen(pipeName(claudeDir), () => resolve(server));
    });
  }
  function tryFile(code) {
    fs.mkdirSync(dir, { recursive: true });
    let h;
    try { h = fs.openSync(file, 'wx'); } catch (e) { if (e.code === 'EEXIST') return false; throw e; }
    try { fs.writeSync(h, code); fs.fsyncSync(h); } finally { fs.closeSync(h); }
    return true;
  }
  /** What is in the lock file now, to show and to compare before Unlock: { code, mtimeMs, size } or null. */
  function shown() {
    try { const st = fs.statSync(file); let code = ''; try { code = fs.readFileSync(file, 'utf8').slice(0, 64); } catch { /* unreadable: shown as empty */ } return { code, mtimeMs: st.mtimeMs, size: st.size }; } catch { return null; }
  }

  const lock = {
    file,
    /** { ok: true } or { ok: false, why: 'network' | 'busy' | 'missing', shown } after waiting up to waitMs. */
    async acquire() {
      if (held) throw new Error('this window already holds the Library lock');
      if (networkPath(claudeDir)) return { ok: false, why: 'network' }; // as written, before anything is looked up
      let real;
      try { real = fs.realpathSync.native(claudeDir); } catch { return { ok: false, why: 'missing' }; }
      if (networkPath(real)) return { ok: false, why: 'network' }; // a link that leads to a network folder
      const code = crypto.randomBytes(16).toString('hex');
      for (const until = Date.now() + waitMs; ;) {
        if (platform === 'win32') { const s = await tryPipe(); if (s) { held = s; return { ok: true }; } }
        else if (tryFile(code)) { held = code; return { ok: true }; }
        if (Date.now() > until) return { ok: false, why: 'busy', shown: platform === 'win32' ? null : shown() };
        await sleep(pollMs);
      }
    },
    /** True while this window still owns the lock. Checked right before each rename and save (the Mac and Linux file). */
    own() {
      if (!held) return false;
      if (platform === 'win32') return true;
      try { return fs.readFileSync(file, 'utf8') === held; } catch { return false; }
    },
    async release() {
      const h = held; held = null;
      if (!h) return;
      if (platform === 'win32') await new Promise((r) => h.close(() => r()));
      else if ((() => { try { return fs.readFileSync(file, 'utf8') === h; } catch { return false; } })()) fs.rmSync(file, { force: true });
    },
    /** Mac and Linux Unlock, after the person confirmed every other window is closed: only if it is still what was shown. */
    unlock(was) {
      const now = shown();
      if (!now || !was || now.code !== was.code || now.mtimeMs !== was.mtimeMs || now.size !== was.size) return false;
      fs.rmSync(file, { force: true });
      return true;
    },
    /** Runs fn while holding the lock. Throws an Error with .why ('busy', 'network', 'missing') when it cannot. */
    async with(fn) {
      const got = await lock.acquire();
      if (!got.ok) throw Object.assign(new Error(got.why === 'busy' ? 'Another VS Code window is changing the Library. Try again in a moment.' : got.why === 'network' ? 'The Claude folder is on a network path, which the Library does not support.' : 'The Claude folder could not be found.'), { why: got.why, shown: got.shown });
      try { return await fn(); } finally { await lock.release(); }
    },
  };
  return lock;
}

module.exports = { createLock, pipeName, networkPath, WAIT_MS };
