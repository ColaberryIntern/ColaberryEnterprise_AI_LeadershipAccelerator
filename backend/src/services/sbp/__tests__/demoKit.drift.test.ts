/**
 * The single-source-of-truth guard for the demo kit.
 *
 * `demoKit.ts` ships bytes from `demoKitAssets.generated.ts` because `tsc` does not copy non-TS
 * files into `dist/`. That creates exactly the hazard this repo warns about: two copies of the
 * same content, one readable and one shipped, free to drift. These tests bind them.
 *
 * Tests read from SOURCE (not dist), so `demoKitAssets/` is present here even though it is absent
 * from the production image. That asymmetry is the whole reason the drift check belongs in CI.
 */
import fs from 'fs';
import path from 'path';
import { demoKitFiles } from '../demoKit';
import {
  DEMO_KIT_ENGINE_PATH,
  DEMO_KIT_SCAFFOLD_PATH,
  DEMO_KIT_EVENTS_PATH,
  DEMO_KIT_SHAPE_PATH,
  DEMO_KIT_VERSION_PATH,
  DEMO_KIT_STANDALONE_PATH,
  DEMO_KIT_CONTRACT_PATH,
  CONNECTED_DEMO_ENTRY_PATH,
  CONNECTED_DEMO_SPEC_PATH,
  CONNECTED_DEMO_STANDALONE_PATH,
} from '../connectedDemoStory';
import { isAllowedPath } from '../renderDocs';

const ASSET_DIR = path.resolve(__dirname, '../demoKitAssets');

/* eslint-disable @typescript-eslint/no-var-requires */
const { composeEngineHtml } = require(
  path.resolve(__dirname, '..', '..', '..', '..', '..', 'scripts', 'lib', 'inlineVisualRules.js'),
) as { composeEngineHtml: (raw?: string) => string };

/** Asset file on disk -> the kit path it is published at. */
const PAIRS: ReadonlyArray<[string, string]> = [
  ['index.html', DEMO_KIT_ENGINE_PATH],
  ['scaffold-demo-spec.mjs', DEMO_KIT_SCAFFOLD_PATH],
  ['scaffold-demo-events.mjs', DEMO_KIT_EVENTS_PATH],
  ['scaffold-shape-to-screens.mjs', DEMO_KIT_SHAPE_PATH],
  ['scaffold-kit-version.mjs', DEMO_KIT_VERSION_PATH],
  ['build-standalone.mjs', DEMO_KIT_STANDALONE_PATH],
  ['DEMO_SPEC_CONTRACT.md', DEMO_KIT_CONTRACT_PATH],
];

describe('demoKit: one copy, enforced', () => {
  /*
   * The exact set, not a count. A count fails on any addition and says nothing about which file
   * went missing, and it had to be edited every time the kit grew, which is a test that reports
   * change rather than breakage.
   */
  it('ships exactly the files the student is promised, and no others', () => {
    expect(demoKitFiles().map((f) => f.path).sort()).toEqual([...PAIRS.map(([, kit]) => kit)].sort());
  });

  /*
   * Both modules the scaffold reaches for BY RELATIVE PATH, so "shipped" and "shipped beside" are
   * the same requirement. A student whose bundle is missing either one gets a tool that dies on
   * its first line, which is the failure this test exists to make impossible.
   */
  it.each([
    ['scaffold-demo-events.mjs', DEMO_KIT_EVENTS_PATH],
    ['scaffold-shape-to-screens.mjs', DEMO_KIT_SHAPE_PATH],
    ['scaffold-kit-version.mjs', DEMO_KIT_VERSION_PATH],
  ])('ships %s beside the scaffold that imports it', (file, kitPath) => {
    const paths = demoKitFiles().map((f) => f.path);
    expect(paths).toContain(kitPath);
    expect(kitPath.replace(/[^/]+$/, '')).toBe(DEMO_KIT_SCAFFOLD_PATH.replace(/[^/]+$/, ''));
    const scaffold = demoKitFiles().find((f) => f.path === DEMO_KIT_SCAFFOLD_PATH)!.content;
    expect(scaffold).toContain(`from './${file}'`);
  });

  /*
   * Compared ignoring line endings, and the reason is a constraint rather than a concession.
   *
   * The shipped constant is a TEMPLATE LITERAL, and ECMAScript normalizes CRLF to LF inside one
   * at parse time. So on any checkout that materializes CRLF - which `core.autocrlf` does on
   * Windows, and which `.gitattributes` does not override for these assets - byte equality
   * between the file and the constant is UNACHIEVABLE by construction, no matter how correct the
   * generator is.
   *
   * This was latent and would have bitten somebody else: these files were written by hand and had
   * never been through a git checkout, so locally they were LF and the comparison passed. The
   * first checkout round-trip turned them CRLF and 772 lines "differed" with identical content.
   * A fresh clone on Windows would have produced the same failure for the next person.
   *
   * The check keeps its teeth. Normalizing endings is not the same as trimming or truncating:
   * a changed character, a dropped line or a truncated file still fails, which the control below
   * proves. `generateDemoKitAssets.js --check` normalizes for exactly this reason and says so.
   */
  const lf = (s: string) => s.split('\r\n').join('\n');

  it.each(PAIRS)('%s is identical to the shipped constant', (file, kitPath) => {
    /*
     * The engine is the one asset that is COMPOSED rather than copied: `index.html` carries a
     * marker where the visual rules are inlined from `demoVisual/*.ts`, their one source. So the
     * comparison for it is against the composed value, through the SAME function the generator
     * uses. Comparing it to the raw file instead would be a check that can only ever fail, and
     * duplicating the composition here would be the second copy this whole file exists to stop.
     */
    const onDisk = file === 'index.html'
      ? composeEngineHtml()
      : fs.readFileSync(path.join(ASSET_DIR, file), 'utf8');
    const shipped = demoKitFiles().find((f) => f.path === kitPath);
    expect(shipped).toBeDefined();
    // Full equality, not a length or prefix check: a truncated engine would pass those.
    expect(lf(shipped!.content)).toBe(lf(onDisk));
  });

  it('the shipped engine carries the visual rules, not the marker', () => {
    // The failure this guards is silent: an engine that loads and renders everything as text,
    // with nothing in the output saying the rules were dropped on the way in.
    const engine = demoKitFiles().find((f) => f.path === DEMO_KIT_ENGINE_PATH);
    expect(engine!.content).toContain('var VISUAL = (function () {');
    expect(engine!.content).not.toContain('/* __VISUAL_RULES__ */');
  });

  it('and the comparison still catches a real difference, not just a line-ending one', () => {
    // The control. Without it, a normalizer with a bug - one that stripped whitespace, or
    // compared lengths - would make every assertion above pass on content that had drifted.
    const engine = demoKitFiles()[0].content;
    expect(lf(engine)).not.toBe(lf(`${engine} `)); // one trailing space
    expect(lf(engine)).not.toBe(lf(engine.slice(0, -10))); // truncated
    expect(lf(engine)).not.toBe(lf(engine.replace('Simulated, not live', 'Live data')));
    // And it treats the two endings as equal, which is the whole point.
    expect(lf('a\r\nb')).toBe(lf('a\nb'));
  });

  it('is deterministic: two calls produce identical paths AND contents in identical order', () => {
    const a = demoKitFiles();
    const b = demoKitFiles();
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it('no file is empty, which a failed generation would produce silently', () => {
    for (const f of demoKitFiles()) {
      expect(f.content.length).toBeGreaterThan(100);
    }
  });

  /**
   * The orphan check, and why it reads the DIRECTORY rather than the PAIRS list.
   *
   * Every other test here iterates the hardcoded PAIRS list, so it can only check files somebody
   * remembered to add to it. An independent verifier proved the gap by dropping a fifth file into
   * `demoKitAssets/`: all 15 tests still passed while that file was silently never shipped to any
   * repo. Reading the directory closes it, so adding an asset without wiring it fails here.
   */
  it('every file in demoKitAssets/ is actually shipped: no orphans', () => {
    const onDisk = fs.readdirSync(ASSET_DIR).sort();
    const shipped = demoKitFiles().map((f) => f.path.replace('docs/demo-kit/', '')).sort();
    expect(shipped).toEqual(onDisk);
  });
});

describe('demoKit: path policy, asserted in BOTH directions', () => {
  // Direction 1: what the PLATFORM writes must be allowed, or renderDocs throws.
  it.each(PAIRS.map(([, p]) => p))('platform-written path %s passes isAllowedPath', (kitPath) => {
    expect(isAllowedPath(kitPath)).toBe(true);
  });

  /**
   * Direction 2, and the one that actually catches a bug.
   *
   * `demo/**` is written by the BUILDER's own agent in their repo, never by the platform, exactly
   * as `index.html` is for STORY-000. It is deliberately OUTSIDE `PATH_ALLOWLIST`. If a future
   * change has the platform emit into `demo/`, renderDocs would reject it - and this test says so
   * at the point of the mistake rather than leaving someone to debug a RenderError.
   *
   * Asserting only direction 1 would be the one-way test this repo keeps rediscovering.
   */
  it.each([
    CONNECTED_DEMO_ENTRY_PATH,
    CONNECTED_DEMO_SPEC_PATH,
    CONNECTED_DEMO_STANDALONE_PATH,
  ])('builder-written path %s is NOT platform-writable', (demoPath) => {
    expect(isAllowedPath(demoPath)).toBe(false);
  });

  it('every kit file lives under docs/demo-kit/, which is why direction 1 holds', () => {
    for (const f of demoKitFiles()) {
      expect(f.path.startsWith('docs/demo-kit/')).toBe(true);
    }
  });
});
