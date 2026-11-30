#!/usr/bin/env node
/**
 * Generate `backend/src/services/sbp/demoKitAssets.generated.ts` from the readable asset files
 * in `backend/src/services/sbp/demoKitAssets/`.
 *
 * ## Why this exists rather than a runtime readFileSync
 *
 * The backend builds with plain `tsc` (`backend/package.json` -> `"build": "tsc"`), which does
 * NOT copy non-TS files into `dist/`. The repo already learned this the hard way: `Dockerfile:63`
 * carries the comment "tsc does not copy .json, so without this the files are simply absent from
 * the image", and line 69 is the explicit `COPY --from=builder ... capabilities` that fixes it
 * for agent-domain capabilities.
 *
 * Taking that route for the demo kit would mean editing the Dockerfile, which this run's
 * execution contract classes as ESCALATE-tier. Inlining the bytes as TypeScript needs no
 * infrastructure change and is what `capabilitySkillFiles()` already does for its constant files.
 *
 * ## Why a generator rather than hand-pasted strings
 *
 * The engine is ~37KB of HTML containing backticks and `${`, so hand-maintaining it as a
 * template literal is how two copies drift. The `.html`/`.mjs`/`.md` files stay the readable
 * source of truth; this emits the shipped constant; and `demoKit.drift.test.ts` asserts the two
 * are byte-identical, so a stale generated file fails CI instead of shipping.
 *
 * Usage: node scripts/generateDemoKitAssets.js [--check]
 *   --check exits non-zero if the generated file is stale, without rewriting it.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { composeEngineHtml } = require('./lib/inlineVisualRules');
const { emitScaffoldModules } = require('./lib/inlineScaffold');

const ASSET_DIR = path.resolve(__dirname, '../backend/src/services/sbp/demoKitAssets');
const OUT = path.resolve(__dirname, '../backend/src/services/sbp/demoKitAssets.generated.ts');

/** Every kit file, and the constant each becomes. Order is fixed so output is deterministic. */
const ASSETS = [
  { file: 'index.html', konst: 'DEMO_KIT_ENGINE_HTML' },
  { file: 'scaffold-demo-spec.mjs', konst: 'DEMO_KIT_SCAFFOLD_MJS' },
  { file: 'scaffold-demo-events.mjs', konst: 'DEMO_KIT_EVENTS_MJS' },
  { file: 'scaffold-shape-to-screens.mjs', konst: 'DEMO_KIT_SHAPE_MJS' },
  { file: 'scaffold-kit-version.mjs', konst: 'DEMO_KIT_VERSION_MJS' },
  { file: 'build-standalone.mjs', konst: 'DEMO_KIT_STANDALONE_MJS' },
  { file: 'DEMO_SPEC_CONTRACT.md', konst: 'DEMO_KIT_CONTRACT_MD' },
];

/**
 * Escape for a TypeScript template literal. Backslash FIRST, or the escapes we add below get
 * escaped again. `${` must be broken or the literal starts interpolating the file's own text.
 */
function escapeForTemplate(s) {
  return s
    .replace(/\\/g, '\\\\')
    .replace(/`/g, '\\`')
    .replace(/\$\{/g, '\\${');
}

function build() {
  const parts = [
    '/* GENERATED FILE - DO NOT EDIT BY HAND.',
    ' *',
    ' * Source of truth: backend/src/services/sbp/demoKitAssets/',
    ' * Regenerate:      node scripts/generateDemoKitAssets.js',
    ' * Verified by:     demoKit.drift.test.ts (fails CI if this file is stale)',
    ' *',
    ' * Inlined rather than read at runtime because `tsc` does not copy non-TS files into dist/',
    ' * and adding a Dockerfile COPY is ESCALATE-tier in this run\'s execution contract.',
    ' */',
    '',
  ];
  for (const { file, konst } of ASSETS) {
    /*
     * The engine is COMPOSED, not copied. `index.html` on disk carries a marker where the visual
     * rules go, and they are inlined from the TypeScript that is their one source (see
     * scripts/lib/inlineVisualRules.js). So the readable file is the readable half and this
     * constant is the whole engine. Every other asset is still byte-for-byte.
     */
    const raw = file === 'index.html'
      ? composeEngineHtml()
      : fs.readFileSync(path.join(ASSET_DIR, file), 'utf8');
    parts.push(file === 'index.html'
      ? `/** \`demoKitAssets/index.html\` with demoVisual/*.ts inlined at its marker. */`
      : `/** Byte-for-byte \`demoKitAssets/${file}\`. */`);
    parts.push(`export const ${konst} = \`${escapeForTemplate(raw)}\`;`);
    parts.push('');
  }
  return parts.join('\n');
}

/*
 * Some kit files are EMITTED from TypeScript before anything is bundled.
 *
 * `scaffold-demo-events.mjs` is one of them: the platform runs the same derivation server-side,
 * so the source is `demoScaffold/*.ts` and the student-facing module is generated from it. The
 * file still lands on disk in `demoKitAssets/`, which is what keeps the drift test's pairing and
 * its orphan sweep working unchanged.
 */
function syncScaffoldModules(checkOnly) {
  const emitted = emitScaffoldModules();
  const stale = [];
  for (const [name, content] of Object.entries(emitted)) {
    const file = path.join(ASSET_DIR, name);
    const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    if (current !== null && normalizeEndings(current) === normalizeEndings(content)) continue;
    if (checkOnly) stale.push(name); else fs.writeFileSync(file, content);
  }
  return stale;
}

/**
 * Compare ignoring line endings.
 *
 * This checkout stores CRLF (core.autocrlf) while build() joins with a bare LF, so a raw
 * comparison reported STALE on a clean tree. A check that cries wolf is worse than no check:
 * the first few false alarms teach everyone to ignore the real one. The VALUES are unaffected
 * either way, because ECMAScript normalizes CRLF to LF inside template literals, which is
 * exactly why the drift test passed while --check failed.
 */
const normalizeEndings = (s) => s.split('\r\n').join('\n');
const sameIgnoringEndings = (a, b) => a !== null && normalizeEndings(a) === normalizeEndings(b);

/*
 * WHICH ENGINE BUILT THIS DEMO.
 *
 * A spec records its plan, its hash and its seed, and nothing at all about the thing that drew
 * it. So "which demos predate the new shape work" was answered by comparing artifact upload
 * times against merge times, by hand, which is archaeology rather than a query. Every future
 * engine improvement would ask the same question again.
 *
 * The value is a CONTENT HASH, not a hand-maintained number, because a hand-maintained number
 * drifts from what it names the moment somebody forgets to bump it, and the question being
 * answered is "which engine exactly", not "which release".
 *
 * The version file is excluded from its own hash. Including it would be a fixed point that has
 * to be solved rather than computed, and the exclusion is what makes the value well defined.
 */
const VERSION_FILE = 'scaffold-kit-version.mjs';

/**
 * The hash, as a PURE function of a name-to-content map.
 *
 * Pure so it can be tested without a repo: a mutation that hashed a constant instead of the
 * files survived a test suite that only checked the SHAPE of the value, because a constant is
 * also twelve hex characters and also matches the file it was written into.
 */
function kitVersionOf(contents) {
  const sum = crypto.createHash('sha256');
  /*
   * Sorted, so the value depends on the bytes and not on the order a caller happens to pass them
   * in. Deliberately the DEFAULT sort rather than `localeCompare`: locale-aware ordering puts
   * `build-standalone.mjs` before `DEMO_SPEC_CONTRACT.md` in one locale and after it in another,
   * which would give one engine two different versions depending on the machine that built it.
   * That is the exact failure this value exists to rule out.
   */
  for (const file of Object.keys(contents).sort()) {
    if (file === VERSION_FILE) continue;
    sum.update(file);
    // Line endings normalized for the same reason --check ignores them: this checkout stores
    // CRLF and the values are LF once inside a template literal, so raw bytes would give two
    // different versions for one engine depending on who checked it out.
    sum.update(normalizeEndings(contents[file]));
  }
  return sum.digest('hex').slice(0, 12);
}

function kitVersion(emitted) {
  const contents = {};
  for (const { file } of ASSETS) {
    if (file === VERSION_FILE) continue;
    contents[file] = Object.prototype.hasOwnProperty.call(emitted, file)
      ? emitted[file]
      : fs.readFileSync(path.join(ASSET_DIR, file), 'utf8');
  }
  return kitVersionOf(contents);
}

function syncKitVersion(checkOnly, emitted) {
  const value = kitVersion(emitted);
  const body = [
    '/* GENERATED FILE - DO NOT EDIT BY HAND.',
    ' *',
    ' * The content hash of every other file in this kit, which is what `source.kit_version` in a',
    ' * generated demo spec records. It answers one question: which engine drew this demo.',
    ' *',
    ' * Regenerate: node scripts/generateDemoKitAssets.js',
    ' */',
    `export const KIT_VERSION = '${value}';`,
    '',
  ].join('\n');
  const file = path.join(ASSET_DIR, VERSION_FILE);
  const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  if (sameIgnoringEndings(current, body)) return null;
  if (checkOnly) return VERSION_FILE;
  fs.writeFileSync(file, body);
  return null;
}

/*
 * Exported so the hash can be tested as a function rather than as a shape. Everything below the
 * export is the COMMAND, guarded, because requiring this file to reach `kitVersionOf` must not
 * regenerate the bundle or call `process.exit`.
 */
module.exports = { kitVersionOf, KIT_VERSION_FILE: VERSION_FILE };

if (require.main !== module) return;

const check = process.argv.includes('--check');


// Emitted BEFORE the bundle is built, because the bundle reads these files off disk.
const staleScaffold = syncScaffoldModules(check);
/*
 * The version comes AFTER the TypeScript-emitted modules and BEFORE the bundle, because it
 * hashes what those modules just wrote. Emitted in the other order it would name the previous
 * engine, which is worse than naming none.
 */
const staleVersion = syncKitVersion(check, emitScaffoldModules());
if (staleVersion) staleScaffold.push(staleVersion);
const next = build();
const current = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : null;

if (check) {
  if (staleScaffold.length) {
    console.error(`[demo-kit-assets] STALE (emitted from TypeScript): ${staleScaffold.join(', ')}`);
    process.exit(1);
  }
  if (!sameIgnoringEndings(current, next)) {
    console.error('[demo-kit-assets] STALE: run `node scripts/generateDemoKitAssets.js`');
    process.exit(1);
  }
  console.log('[demo-kit-assets] up to date');
} else {
  fs.writeFileSync(OUT, next);
  console.log(`[demo-kit-assets] wrote ${OUT} (${(next.length / 1024).toFixed(1)} KB)`);
}
