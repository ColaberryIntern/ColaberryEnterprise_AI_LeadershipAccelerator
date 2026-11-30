/**
 * The kit version has to be a function of the kit, and only the shape of it was tested.
 *
 * Two mutations survived the first suite: hashing a CONSTANT instead of the files, and folding
 * the version file into its own hash. Both survived for the same reason, which is that every
 * assertion was about the VALUE'S SHAPE. A constant is also twelve hex characters, and it also
 * matches the file it was written into, because it was written into it.
 *
 * So the hash is now a pure function of a name-to-content map and these tests are about what it
 * DEPENDS ON, which is the only property that makes it worth recording at all.
 */
import path from 'path';

/* eslint-disable @typescript-eslint/no-var-requires */
const { kitVersionOf, KIT_VERSION_FILE } = require(
  path.resolve(__dirname, '..', '..', '..', '..', '..', 'scripts', 'generateDemoKitAssets.js'),
) as { kitVersionOf: (c: Record<string, string>) => string; KIT_VERSION_FILE: string };

const KIT = {
  'index.html': '<!doctype html><title>engine</title>',
  'scaffold-demo-spec.mjs': 'export const a = 1;',
  'DEMO_SPEC_CONTRACT.md': '# contract',
};

describe('the kit version is a function of the kit', () => {
  it('is twelve hex characters', () => {
    expect(kitVersionOf(KIT)).toMatch(/^[0-9a-f]{12}$/);
  });

  it('is the SAME for the same bytes', () => {
    expect(kitVersionOf(KIT)).toBe(kitVersionOf({ ...KIT }));
  });

  it('CHANGES when one byte of one file changes', () => {
    // The assertion the first suite was missing. Without it, hashing a constant passes.
    const nudged = { ...KIT, 'index.html': '<!doctype html><title>engine.</title>' };
    expect(kitVersionOf(nudged)).not.toBe(kitVersionOf(KIT));
  });

  it('CHANGES when a file is added or removed', () => {
    expect(kitVersionOf({ ...KIT, 'new.mjs': 'x' })).not.toBe(kitVersionOf(KIT));
    const { 'DEMO_SPEC_CONTRACT.md': _dropped, ...fewer } = KIT;
    expect(kitVersionOf(fewer)).not.toBe(kitVersionOf(KIT));
  });

  it('IGNORES the version file, which is what makes the value well defined', () => {
    /*
     * A version file inside its own hash is a fixed point rather than a value: each run would
     * write a file that changes the next run's answer, and the generator would never settle.
     */
    const a = kitVersionOf({ ...KIT, [KIT_VERSION_FILE]: "export const KIT_VERSION = 'aaaaaaaaaaaa';" });
    const b = kitVersionOf({ ...KIT, [KIT_VERSION_FILE]: "export const KIT_VERSION = 'bbbbbbbbbbbb';" });
    expect(a).toBe(b);
    expect(a).toBe(kitVersionOf(KIT));
  });

  it('does not depend on the order the files are handed over', () => {
    const reversed = Object.fromEntries(Object.entries(KIT).reverse());
    expect(kitVersionOf(reversed)).toBe(kitVersionOf(KIT));
  });

  it('does not depend on line endings, so two checkouts agree', () => {
    // This repo stores LF and checks out CRLF. Raw bytes would give one engine two versions
    // depending on who cloned it, which is the opposite of what the field is for.
    const crlf = Object.fromEntries(
      Object.entries(KIT).map(([k, v]) => [k, `${v}\r\nline two\r\n`]),
    );
    const lf = Object.fromEntries(
      Object.entries(KIT).map(([k, v]) => [k, `${v}\nline two\n`]),
    );
    expect(kitVersionOf(crlf)).toBe(kitVersionOf(lf));
  });

  it('distinguishes the same content under a different name', () => {
    // The name is hashed too: moving a file is a change to the kit even if nothing was edited.
    expect(kitVersionOf({ 'a.mjs': 'same' })).not.toBe(kitVersionOf({ 'b.mjs': 'same' }));
  });

  it('can be required without running the generator', () => {
    // The guard that makes all of the above possible: requiring this file must not regenerate
    // the bundle or call process.exit, which is what it did before.
    expect(typeof kitVersionOf).toBe('function');
    expect(KIT_VERSION_FILE).toBe('scaffold-kit-version.mjs');
  });
});
