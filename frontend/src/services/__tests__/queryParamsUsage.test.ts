import * as fs from 'fs';
import * as path from 'path';
import { params } from '../queryParams';

/**
 * A ratchet on ONE confusion, because this repo has two functions called `params` that
 * return different types, and mixing them up is silent.
 *
 *   `./queryParams`          exports `params(q): string`  -> a "?a=b" QUERY STRING
 *   `explorerGrowthApi.ts`  declares `params(q): Record<string, string>` locally -> an OBJECT
 *
 * Both call shapes are correct for their own helper and WRONG for the other:
 *
 *   string helper -> `api.get(url + params(q))`            correct
 *   string helper -> `api.get(url, { params: params(q) })` THROWS in axios 1.13
 *   object helper -> `api.get(url, { params: params(q) })` correct
 *   object helper -> `api.get(url + params(q))`            yields "/path[object Object]"
 *
 * #4369 moved `mayaBrainApi.ts` from the object helper to the string helper and kept the
 * object call shape, which broke every branded Brain read for 8 days. Neither failure
 * mode is visible in a mocked unit test unless something asserts the shape, so this is
 * that something.
 */

const SERVICES = path.join(__dirname, '..');

function serviceFiles(): string[] {
  return fs.readdirSync(SERVICES)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts'))
    .map((f) => path.join(SERVICES, f));
}

/** Files that take `params` from the shared, STRING-returning helper. */
function importsSharedParams(src: string): boolean {
  return /import\s*\{[^}]*\bparams\b[^}]*\}\s*from\s*'\.\/queryParams'/.test(src);
}

describe('the shared helper returns a query string, and callers must treat it as one', () => {
  it('returns a "?"-prefixed string when there is anything to send', () => {
    expect(params({ brand_id: 'abc' })).toBe('?brand_id=abc');
  });

  it('returns an EMPTY string when there is nothing, which is why the bug hid', () => {
    // Empty is falsy, so `{ params: '' }` is harmless in axios. Only a non-empty string
    // throws. Any test that exercises only the empty case proves nothing.
    expect(params({ brand_id: undefined })).toBe('');
    expect(params({})).toBe('');
  });

  it('keeps false, which is a value, and drops undefined and empty string', () => {
    expect(params({ a: false })).toBe('?a=false');
    expect(params({ a: undefined, b: '', c: 1 })).toBe('?c=1');
  });

  it('is a string and not an object, which is the whole distinction', () => {
    expect(typeof params({ a: 1 })).toBe('string');
  });
});

describe('no service hands the string helper to axios as an options bag', () => {
  const offenders: string[] = [];
  for (const file of serviceFiles()) {
    const src = fs.readFileSync(file, 'utf8');
    if (!importsSharedParams(src)) continue;
    // `params: params(` is the exact shape that throws when `params` is the string one.
    //
    // Comment lines are skipped. A raw text scan that counts prose finds the sentence
    // EXPLAINING the bad shape and reports the fix as the bug, which is what happened the
    // first time this ran: the only offender it found was the comment above the fix.
    src.split('\n').forEach((line, i) => {
      const t = line.trim();
      if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) return;
      if (/params:\s*params\(/.test(line)) {
        offenders.push(`${path.basename(file)}:${i + 1} ${t}`);
      }
    });
  }

  it('finds none', () => {
    expect(offenders).toEqual([]);
  });

  it('actually scanned the files it claims to, so an empty pass is not a silent miss', () => {
    const scanned = serviceFiles()
      .filter((f) => importsSharedParams(fs.readFileSync(f, 'utf8')))
      .map((f) => path.basename(f));
    // The control. If the import pattern ever stops matching, this fails loudly rather
    // than letting the ratchet quietly scan nothing and report success.
    expect(scanned.length).toBeGreaterThan(0);
    expect(scanned).toContain('mayaBrainApi.ts');
  });
});
