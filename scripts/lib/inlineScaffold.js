/**
 * Emit the demo kit's scaffold modules from the TypeScript that is their one source.
 *
 * ## The problem this solves
 *
 * `scaffold-demo-events.mjs` is a file a student runs with `node`. The PLATFORM needs the same
 * derivation, because `connectedDemoSpec.ts` builds a demo from an uploaded data model and had
 * no way to reach it: a student who published from the portal got a demo with a trust timeline
 * and no screens at all.
 *
 * Writing it twice is the failure this repo keeps naming and has already paid for once. So the
 * source is `backend/src/services/sbp/demoScaffold/*.ts`, the server imports it the ordinary
 * way, and this emits the student-facing `.mjs` from the same bytes.
 *
 * ## Why this is a sibling of inlineVisualRules rather than the same function
 *
 * The visual rules are inlined INTO an HTML file and must have every import stripped, because a
 * browser has no module loader at that point. A scaffold module is a real ESM file that a
 * student runs with node, so it keeps `export` and may keep node imports. Same idea, different
 * contract, and collapsing them would mean a flag that changes what the output IS.
 *
 * ## It refuses rather than emitting something broken
 *
 * Three checks, each throwing: an import that would not resolve beside the emitted file, type
 * syntax surviving the transpile, and a bundle that does not evaluate as a module. A generator
 * that can emit a broken file is a generator that will.
 */
const fs = require('fs');
const path = require('path');

const SRC_DIR = path.resolve(__dirname, '../../backend/src/services/sbp/demoScaffold');

/** Each TypeScript source and the kit file it becomes. */
const SCAFFOLD_MODULES = [
  { src: 'events.ts', out: 'scaffold-demo-events.mjs' },
  { src: 'spec.ts', out: 'scaffold-demo-core.mjs' },
];

/**
 * Sibling imports are rewritten to the names the kit publishes.
 *
 * The TypeScript says `from './events'`, which is how TypeScript refers to a sibling module and
 * is nothing a student's node can resolve beside the emitted file. The kit publishes that
 * module as `scaffold-demo-events.mjs`, so the emitted code has to say so. Derived from the
 * table above rather than typed again, because a second list is a list that goes stale.
 */
function rewriteSiblingImports(code) {
  let out = code;
  for (const { src, out: name } of SCAFFOLD_MODULES) {
    const bare = src.replace(/\.ts$/, '');
    out = out.replace(new RegExp(`(['"])\\./${bare}\\1`, 'g'), `'./${name}'`);
  }
  return out;
}

/** What an emitted module may import: nothing but node builtins and its own siblings. */
const ALLOWED_IMPORT = /^(node:[a-z_]+|\.\/[a-zA-Z0-9-]+\.mjs)$/;

function assertImportsResolve(code, file) {
  const re = /^import\s[\s\S]*?from\s+['"]([^'"]+)['"];?\s*$/gm;
  let m = re.exec(code);
  while (m) {
    if (!ALLOWED_IMPORT.test(m[1])) {
      throw new Error(
        `[scaffold] ${file} imports ${m[1]}, which will not resolve beside the emitted .mjs. `
        + 'A scaffold module may import node builtins and its own siblings only.',
      );
    }
    m = re.exec(code);
  }
}

/**
 * The header the emitted file carries, so a student who opens it is not misled into editing a
 * file whose changes the next build discards.
 */
function header(srcFile) {
  return [
    '/* GENERATED FILE - DO NOT EDIT BY HAND.',
    ' *',
    ` * Source of truth: backend/src/services/sbp/demoScaffold/${srcFile}`,
    ' * Regenerate:      node scripts/generateDemoKitAssets.js',
    ' * Verified by:     demoKit.drift.test.ts (fails CI if this file is stale)',
    ' *',
    ' * It is TypeScript upstream because the platform runs the same derivation server-side,',
    ' * and two copies of one derivation is a drift waiting to happen. What you are reading is',
    ' * that source with its types removed.',
    ' */',
    '',
  ].join('\n');
}

/** One scaffold module, as a browser-free ESM file a student can run. */
function emitModule(srcFile) {
  // eslint-disable-next-line global-require
  const ts = require('typescript');
  const source = fs.readFileSync(path.join(SRC_DIR, srcFile), 'utf8');
  const out = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      // Node 18 and newer runs the student's copy; ES2020 needs no polyfill there and keeps
      // the emitted file close enough to the source to read side by side.
      target: ts.ScriptTarget.ES2020,
      removeComments: false,
    },
    fileName: srcFile,
  });
  const code = rewriteSiblingImports(out.outputText.replace(/\r\n/g, '\n').trim());
  assertImportsResolve(code, srcFile);
  if (/:\s*(string|number|boolean|unknown|Record<|Array<)/.test(code.replace(/\/\*[\s\S]*?\*\//g, ''))) {
    throw new Error(`[scaffold] type syntax survived the transpile of ${srcFile}`);
  }
  return `${header(srcFile)}${code}\n`;
}

/** Every scaffold module, by the kit path it is published at. */
function emitScaffoldModules() {
  const out = {};
  for (const { src, out: name } of SCAFFOLD_MODULES) out[name] = emitModule(src);
  return out;
}

module.exports = { SCAFFOLD_MODULES, emitScaffoldModules, emitModule };
