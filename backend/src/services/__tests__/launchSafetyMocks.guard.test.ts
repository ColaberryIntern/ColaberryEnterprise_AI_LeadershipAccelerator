/**
 * Guard for stop-guard X1: every test that mocks launchSafety must mock the STRICT reader too.
 *
 * Why. Automated senders ask `readAutomatedSendStop()`, which calls
 * `isKillSwitchActiveStrict()`. A factory mock that only stubs the lenient
 * `isKillSwitchActive` makes the strict call throw a TypeError, which the reader
 * turns into "stopped (unreadable)". A test of "flag on -> nothing sent" would
 * then pass because the mock was incomplete, not because the flag was read.
 * An automock (`jest.mock(path)` with no factory) is worse: the strict reader
 * returns undefined, which reads as "clear". Both are forbidden here, by file name.
 */
import * as fs from 'fs';
import * as path from 'path';

const SRC = path.resolve(__dirname, '../..');
const MOCK = /jest\.mock\(\s*(['"])[^'"]*\/launchSafety\1/g;

function testFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) testFiles(p, out);
    else if (/\.test\.(ts|js)$/.test(entry.name)) out.push(p);
  }
  return out;
}

/** The text of the jest.mock( ... ) call starting at `from`, by bracket balance. */
function callText(src: string, from: number): string {
  let depth = 0;
  let quote: string | null = null;
  for (let i = src.indexOf('(', from); i < src.length; i++) {
    const c = src[i];
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = null; continue; }
    if (c === '\'' || c === '"' || c === '`') quote = c;
    else if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') { depth--; if (depth === 0) return src.slice(from, i + 1); }
  }
  return src.slice(from);
}

export function findIncompleteLaunchSafetyMocks(files: string[]): string[] {
  const problems: string[] = [];
  for (const file of files) {
    if (file === __filename) continue;
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(MOCK)) {
      const call = callText(src, m.index ?? 0);
      const rel = path.relative(SRC, file).replace(/\\/g, '/');
      if (!/,\s*(\(\)|function)/.test(call.slice(m[0].length))) problems.push(`${rel}: automock of launchSafety (no factory)`);
      else if (!call.includes('isKillSwitchActiveStrict')) problems.push(`${rel}: factory lacks isKillSwitchActiveStrict`);
    }
  }
  return problems;
}

describe('launchSafety test mocks (stop-guard X1)', () => {
  it('every launchSafety mock provides isKillSwitchActiveStrict', () => {
    expect(findIncompleteLaunchSafetyMocks(testFiles(SRC))).toEqual([]);
  });

  it('the scan itself catches an incomplete factory and an automock', () => {
    const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'lsguard-'));
    const a = path.join(tmp, 'a.test.ts');
    const b = path.join(tmp, 'b.test.ts');
    const c = path.join(tmp, 'c.test.ts');
    fs.writeFileSync(a, "jest.mock('../launchSafety', () => ({ isKillSwitchActive: jest.fn() }));");
    fs.writeFileSync(b, "jest.mock('../../services/launchSafety');");
    fs.writeFileSync(c, "jest.mock('../launchSafety', () => ({ isKillSwitchActive: jest.fn(), isKillSwitchActiveStrict: jest.fn() }));");
    try {
      const found = findIncompleteLaunchSafetyMocks([a, b, c]);
      expect(found).toHaveLength(2);
      expect(found[0]).toMatch(/lacks isKillSwitchActiveStrict/);
      expect(found[1]).toMatch(/automock/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
