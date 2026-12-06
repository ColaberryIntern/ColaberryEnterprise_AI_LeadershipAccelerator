import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { DOWNLOAD_DIR, SITE_FILES } from '../board/boardDownloadRoutes';

/**
 * SE2.2 (CC-20261205-sch1): the SYNAPSE School starter installers. Each step checks before it acts, a dry run changes
 * nothing, and running it twice gives the same answer ("already installed"). The mac script runs for real here under
 * bash against stub tools that log any install call; the Windows script runs through PowerShell where it exists.
 */
const SITE = path.join(DOWNLOAD_DIR, 'site');
const MAC = path.join(SITE, 'install-mac.sh');
const WIN = path.join(SITE, 'install-windows.ps1');

const GIT_BASH = 'C:/Program Files/Git/bin/bash.exe';
const bash = process.platform === 'win32' ? (fs.existsSync(GIT_BASH) ? GIT_BASH : null) : 'bash';

/** A folder of stub tools. `present` names the ones that exist; each logs its arguments, `code` lists SYNAPSE. */
function stubs(present: string[]): { dir: string; log: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synapse-inst-'));
  const log = path.join(dir, 'calls.log');
  fs.writeFileSync(log, '');
  for (const tool of present) {
    const body = tool === 'code'
      ? '#!/bin/sh\nif [ "$1" = "--list-extensions" ]; then echo ali-local.tab-board; exit 0; fi\necho "code $*" >> "$CALL_LOG"\n'
      : `#!/bin/sh\necho "${tool} $*" >> "$CALL_LOG"\n`;
    fs.writeFileSync(path.join(dir, tool), body, { mode: 0o755 });
  }
  return { dir, log };
}

/** Runs install-mac.sh with only the stub folder (plus the shell's own /usr/bin and /bin) on PATH. */
function runMac(stub: { dir: string; log: string }, labs: string, args: string[]) {
  const cmd = 'S="$(cygpath -u "$STUB_DIR" 2>/dev/null || echo "$STUB_DIR")"; export PATH="$S:/usr/bin:/bin"; bash "$SCRIPT" "$@"';
  const r = spawnSync(bash as string, ['-c', cmd, 'x', ...args], {
    // HOME is the stub folder, so a real ~/.local/bin/claude on the test machine cannot answer for the stubs.
    env: { ...process.env, HOME: stub.dir, STUB_DIR: stub.dir, SCRIPT: MAC, CALL_LOG: stub.log, COLABERRY_LABS_DIR: labs, COLABERRY_BASE: 'http://127.0.0.1:9' },
    encoding: 'utf8', timeout: 60000,
  });
  return { code: r.status, out: (r.stdout || '').replace(/\r/g, ''), calls: fs.readFileSync(stub.log, 'utf8').trim() };
}

describe('the installers are served as SYNAPSE site files', () => {
  it('both are in SITE_FILES as plain text, and both files exist where the route serves them', () => {
    expect(SITE_FILES['install-windows.ps1']).toBe('text/plain; charset=utf-8');
    expect(SITE_FILES['install-mac.sh']).toBe('text/plain; charset=utf-8');
    expect(fs.existsSync(MAC) && fs.existsSync(WIN)).toBe(true);
  });
  it('the mac script has Unix line endings (a CRLF script fails in bash on a student Mac)', () => {
    expect(fs.readFileSync(MAC, 'utf8')).not.toContain('\r');
  });
  it('both download SYNAPSE from the school file and check its SHA-256 before installing', () => {
    for (const f of [MAC, WIN]) {
      const s = fs.readFileSync(f, 'utf8');
      expect(s).toContain('/api/board/download/tab-board-school.vsix/');
      expect(s).toMatch(/x-content-sha256/i);
    }
  });
});

(bash ? describe : describe.skip)('install-mac.sh, run under bash', () => {
  let labs: string;
  beforeEach(() => { labs = fs.mkdtempSync(path.join(os.tmpdir(), 'labs-')); });

  it('everything present: a dry run twice says "already installed" for every step, the same both times, and calls nothing', () => {
    const s = stubs(['code', 'git', 'node', 'npm', 'claude', 'brew']);
    const a = runMac(s, labs, ['--dry-run']), b = runMac(s, labs, ['--dry-run']);
    expect(a.out).toBe(b.out);
    for (const step of ['VS Code', 'Git', 'Node', 'Claude Code', 'SYNAPSE']) expect(a.out).toMatch(new RegExp(`^${step}\\s+already installed$`, 'm'));
    expect(a.out).toMatch(/^Lab folder\s+already there: /m);
    expect([a.code, b.code, a.calls]).toEqual([0, 0, '']);
  });

  it('a missing tool and folder: the dry run says what it would do, the same twice, and changes nothing', () => {
    const s = stubs(['code', 'git', 'node', 'npm', 'brew']);
    const missingLabs = path.join(labs, 'Colaberry Labs');
    const a = runMac(s, missingLabs, ['--dry-run']), b = runMac(s, missingLabs, ['--dry-run']);
    expect(a.out).toBe(b.out);
    expect(a.out).toContain('would run: npm install -g @anthropic-ai/claude-code');
    expect(a.out).toContain('would run: mkdir -p');
    expect(fs.existsSync(missingLabs)).toBe(false);
    expect(a.calls).toBe('');
  });

  it('a real run with everything present installs nothing (idempotent); a missing folder is made once', () => {
    const s = stubs(['code', 'git', 'node', 'npm', 'claude', 'brew']);
    const target = path.join(labs, 'Colaberry Labs');
    const first = runMac(s, target, []), second = runMac(s, target, []);
    expect([first.code, second.code, second.calls]).toEqual([0, 0, '']);
    expect(first.out).toMatch(/^Lab folder\s+made: /m);
    expect(second.out).toMatch(/^Lab folder\s+already there: /m);
    expect(fs.existsSync(target)).toBe(true);
  });

  it('Claude Code from its own installer (~/.local/bin/claude, off PATH) counts as installed', () => {
    const s = stubs(['code', 'git', 'node', 'npm', 'brew']);
    fs.mkdirSync(path.join(s.dir, '.local', 'bin'), { recursive: true });
    fs.writeFileSync(path.join(s.dir, '.local', 'bin', 'claude'), '#!/bin/sh\n', { mode: 0o755 });
    const r = runMac(s, labs, []);
    expect(r.out).toMatch(/^Claude Code\s+already installed$/m);
    expect(r.calls).toBe('');
  });

  it('no Homebrew and no Node: says how to get Homebrew, never pretends, and exits 1', () => {
    const s = stubs(['code', 'git', 'claude']);
    const r = runMac(s, labs, []);
    expect(r.out).toMatch(/^Node\s+missing: install Homebrew from https:\/\/brew\.sh/m);
    expect(r.code).toBe(1);
    expect(r.calls).toBe('');
  });
});

const powershell = process.platform === 'win32' && spawnSync('powershell.exe', ['-NoProfile', '-Command', '1'], { timeout: 30000 }).status === 0;
(powershell ? describe : describe.skip)('install-windows.ps1, run under Windows PowerShell', () => {
  it('parses with no errors, and a failed folder or a refused extension is reported FAILED, never "made"/"installed"', () => {
    const parse = spawnSync('powershell.exe', ['-NoProfile', '-Command',
      `$e=$null; [void][System.Management.Automation.Language.Parser]::ParseFile('${WIN.replace(/'/g, "''")}', [ref]$null, [ref]$e); $e.Count`], { encoding: 'utf8', timeout: 60000 });
    expect(parse.stdout.trim()).toBe('0');
    const s = fs.readFileSync(WIN, 'utf8');
    // A real (non-dry) run would install software on the test machine, so the failure paths are checked in the source.
    expect(s).toMatch(/New-Item -ItemType Directory -Path \$Labs -ErrorAction Stop[\s\S]{0,200}catch \{ Write-Step \$Step "FAILED: could not make[^\n]*\$script:Failed = \$true/);
    expect(s).toMatch(/code --install-extension \$File \| Out-Null\s+if \(\$LASTEXITCODE -eq 0\)[^\n]*else \{ Write-Step \$Step "FAILED: VS Code refused[^\n]*\$script:Failed = \$true/);
  }, 120000);

  it('a dry run twice gives the same answer, changes nothing, and every step is either already done or a "would"', () => {
    const labs = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'labs-')), 'Colaberry Labs');
    const run = () => spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', WIN, '-DryRun'],
      { env: { ...process.env, COLABERRY_LABS_DIR: labs }, encoding: 'utf8', timeout: 120000 });
    const a = run(), b = run();
    expect(a.stdout).toBe(b.stdout);
    expect(a.status).toBe(0);
    const lines = a.stdout.replace(/\r/g, '').split('\n').filter((l) => /^(VS Code|Git|Node|Claude Code|SYNAPSE|Lab folder)\s/.test(l));
    expect(lines).toHaveLength(6);
    for (const l of lines) expect(l).toMatch(/already installed|already there|would /);
    expect(fs.existsSync(labs)).toBe(false);
  }, 300000);
});
