/**
 * The ratchet that stops a fifth signature appearing.
 *
 * Ali asked on 2026-12-10 why mail sent on his behalf sometimes carries a different
 * signature. The answer was that four definitions existed and nothing connected them, so
 * each froze whatever was true the day it was written. Fixing the live ones is half the
 * job; the other half is making sure a fifth cannot arrive unnoticed, because that is how
 * the first four arrived.
 *
 * This walks the source tree, finds every file that writes the signature out by hand, and
 * compares that set with the committed baseline. It fails in BOTH directions:
 *
 *   - a NEW file with its own signature fails, and the message says to import the
 *     canonical module instead
 *   - a baseline file that no longer has one fails, so the list shrinks as files are fixed
 *     and can never describe a world that has moved on
 *
 * It is a static read of the repository: no database, no network, no email.
 */

import * as fs from 'fs';
import * as path from 'path';
import { EXPECTED_HARDCODED_SIGNATURE_FILES } from './fixtures/aliSignatureBaseline';

/**
 * Name AND title together. His name alone is a mention, which appears in hundreds of
 * places and means nothing; the title alone appears in program copy and rename matchers.
 * A file carrying both is writing a signature.
 *
 * Both separators and all three titles are matched, so moving a file between them does not
 * sneak it off the list. The AI-less "Forward Deployed Engineer" was added on 2026-12-11:
 * without it this scan could not see the campaign signature in aliPersonalOutreachService.ts,
 * which is exactly the file that kept the wrong title longest.
 */
const TITLE =
  /Managing Director\s*[|/-]\s*(?:Forward Deployed(?: AI)? Engineer|AI Systems Architect)/;
const NAME = /Ali Muwwakkil/;

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', '.git', 'coverage']);
const READ_EXTS = new Set(['.ts', '.js', '.tsx', '.jsx', '.json', '.md', '.html', '.sh']);

/**
 * The files allowed to hold the words: the canonical module, its own test, and this file.
 *
 * This file is on the list because it caught itself on its first run. The self-checks
 * below have to contain a real name and a real title to prove the detector detects, so
 * the scanner sees a signature here. That is the ratchet working, not a loophole: these
 * three define or verify the signature and none of them sends anything.
 */
const CANONICAL = [
  'backend/src/config/aliSignature.ts',
  'backend/src/config/__tests__/aliSignature.test.ts',
  'backend/src/__tests__/aliSignatureRatchet.test.ts',
];

const REPO_ROOT = path.join(__dirname, '..', '..', '..');

function walk(dir: string, found: string[]): void {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, found);
      continue;
    }
    if (!READ_EXTS.has(path.extname(entry.name))) continue;
    let body: string;
    try {
      body = fs.readFileSync(full, 'utf8');
    } catch {
      continue;
    }
    if (NAME.test(body) && TITLE.test(body)) {
      found.push(path.relative(REPO_ROOT, full).split(path.sep).join('/'));
    }
  }
}

function findHardcodedSignatures(): string[] {
  const found: string[] = [];
  for (const root of ['backend/src', 'scripts']) {
    const abs = path.join(REPO_ROOT, root);
    if (fs.existsSync(abs)) walk(abs, found);
  }
  return found.filter((f) => !CANONICAL.includes(f)).sort();
}

describe('Ali signature ratchet', () => {
  const found = findHardcodedSignatures();

  it('finds no NEW file writing the signature out by hand', () => {
    const baseline = new Set(EXPECTED_HARDCODED_SIGNATURE_FILES);
    const added = found.filter((f) => !baseline.has(f));

    expect({
      message:
        added.length === 0
          ? 'none'
          : [
              'These files write Ali\'s signature out by hand. Four hand-written copies is',
              'what made his signature inconsistent in the first place, so a new one is a',
              'regression rather than a style preference.',
              '',
              'Import it instead:',
              "  import { aliSignatureText } from '../config/aliSignature';",
              '',
              'Use the "letter" variant where a marketing call to action is the wrong',
              'register: a partner support queue, or a transactional note to an enrolled',
              'student.',
              '',
              'If the file genuinely must hold its own copy, add it to',
              'backend/src/__tests__/fixtures/aliSignatureBaseline.ts with a reason.',
            ].join('\n'),
      added,
    }).toEqual({ message: 'none', added: [] });
  });

  it('has no stale baseline entry, so the list can only shrink', () => {
    const foundSet = new Set(found);
    const gone = EXPECTED_HARDCODED_SIGNATURE_FILES.filter((f) => !foundSet.has(f));

    expect({
      message:
        gone.length === 0
          ? 'none'
          : [
              'These files no longer hold their own signature, so they must come OUT of',
              'aliSignatureBaseline.ts. Leaving them in means the next file to grow a',
              'signature could take a freed slot and pass.',
            ].join('\n'),
      gone,
    }).toEqual({ message: 'none', gone: [] });
  });

  it('keeps the exemption list to the three files that define or verify the signature', () => {
    // CANONICAL is the cheapest way to defeat this ratchet: add a sending file to it and
    // the scan passes while that file's signature drifts. Pinning the list means widening
    // it is a visible decision in a diff rather than a quiet one.
    expect(CANONICAL).toEqual([
      'backend/src/config/aliSignature.ts',
      'backend/src/config/__tests__/aliSignature.test.ts',
      'backend/src/__tests__/aliSignatureRatchet.test.ts',
    ]);
  });

  it('does not count the canonical module itself', () => {
    // If this ever fails, the scan is excluding by a path that moved, and the ratchet is
    // measuring the wrong thing.
    for (const f of CANONICAL) {
      expect(fs.existsSync(path.join(REPO_ROOT, f))).toBe(true);
      expect(found).not.toContain(f);
    }
  });

  it('actually detects a signature, rather than passing because it scanned nothing', () => {
    // A scan that silently walks zero files would make both checks above pass forever.
    expect(found.length).toBeGreaterThan(0);
    expect(NAME.test('Ali Muwwakkil')).toBe(true);
    expect(TITLE.test('Managing Director | Forward Deployed AI Engineer')).toBe(true);
    expect(TITLE.test('Managing Director / AI Systems Architect')).toBe(true);
    expect(TITLE.test('Managing Director | Forward Deployed Engineer')).toBe(true);
  });

  it('does not count the role name on its own, which is correct copy', () => {
    // Dozens of files say "Forward Deployed Engineer" about the job rather than about Ali.
    // Counting those would make the ratchet unusable and tempt the next person to widen
    // CANONICAL, which is the one thing that must stay small.
    expect(TITLE.test('Turn your people into Forward Deployed Engineers.')).toBe(false);
  });

  it('does not count a bare mention of his name as a signature', () => {
    expect(NAME.test('Ali Muwwakkil approved this on Thursday.')).toBe(true);
    expect(TITLE.test('Ali Muwwakkil approved this on Thursday.')).toBe(false);
  });

  it('no longer counts the reply path, which now imports the signature', () => {
    // The one file this change actually rewired. Its presence here would mean the rewiring
    // was reverted, which is exactly the regression Ali would notice.
    expect(found).not.toContain('backend/src/services/email/aliEmailStyle.ts');
  });
});
