import fs from 'fs';
import os from 'os';
import path from 'path';
import { checkShare } from '../libraryCheck';
import type { CheckResult } from '../libraryTypes';
import { allExamples } from '../../../routes/__tests__/fixtures/libraryRouteHarness';
import { committedDownload } from '../../../routes/__tests__/fixtures/vsixZip';

/**
 * LB3.4 (CC-20261201-hn2n; execution contract "Both sides use the same rules"): the safety checker that interns
 * actually download agrees with the server's. The COMMITTED download (backend/public/board/tab-board-intern.vsix, the
 * file the public route serves) is unzipped here, and its extension/libcheck.js is loaded with the librules.json beside
 * it. Both checkers then run on every example in libraryCheckExamples.json, and must give the same blocked status and
 * the same findings (file, line, rule and level, in order), with and without the links the board found while reading.
 */
type BoardChecker = { checkShare(share: unknown, opts?: { links?: string[] }): CheckResult };

const { manifest, files } = committedDownload();
const EXAMPLES = allExamples();
let dir = '';
let board: BoardChecker;

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lb34-parity-'));
  for (const name of ['extension/libcheck.js', 'extension/librules.json']) {
    const e = files.find((f) => f.name === name);
    if (!e) throw new Error(`${name} is not in the committed download ${manifest.version}`);
    fs.writeFileSync(path.join(dir, path.basename(name)), e.data);
  }
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  board = require(path.join(dir, 'libcheck.js')) as BoardChecker;
});
afterAll(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

describe('the checker from the committed download agrees with the server', () => {
  it('loads from the download, not from the repository, and its rules are byte-identical to the server rules', () => {
    expect(require.resolve(path.join(dir, 'libcheck.js')).startsWith(dir)).toBe(true);
    const rules = files.find((f) => f.name === 'extension/librules.json')!.data;
    expect(rules.equals(fs.readFileSync(path.join(__dirname, '..', 'libraryRules.json')))).toBe(true);
  });

  it('has examples of both kinds to compare', () => {
    expect(EXAMPLES.length).toBeGreaterThan(20);
    expect([EXAMPLES.some((e) => e.blocked), EXAMPLES.some((e) => !e.blocked), EXAMPLES.some((e) => e.links)]).toEqual([true, true, true]);
  });

  it.each(EXAMPLES.map((e) => [e.id, e] as const))('%s: same blocked status and findings', (_id, e) => {
    const opts = e.links ? { links: e.links } : {};
    const fromBoard = board.checkShare(e.share, opts), fromServer = checkShare(e.share, opts);
    expect({ blocked: fromBoard.blocked, findings: fromBoard.findings }).toEqual({ blocked: fromServer.blocked, findings: fromServer.findings });
    expect(fromServer.blocked).toBe(e.blocked); // the comparison is about the expected answer, not two wrong ones
    if (e.links) {
      const a = board.checkShare(e.share), b = checkShare(e.share); // without the links: the server never receives them
      expect({ blocked: a.blocked, findings: a.findings }).toEqual({ blocked: b.blocked, findings: b.findings });
    }
  });
});
