/**
 * Release a new SYNAPSE board to staff and students in one command (CC-20261201-4x3a).
 *
 * Ali 2026-12-06: "How can staff and students get the latest version easily? I've made a ton of changes and will continue to".
 * Builds the staff (intern) and School .vsix from the extension source, runs each build's safety check (checkInternVsix.js /
 * checkSchoolVsix.js: no personal ids, no Ali-only module), and only when BOTH pass copies them into backend/public/board and
 * rewrites manifest.json and manifest-school.json. After the PR merges and the backend deploys, every board on an
 * update-capable version (1.68.3+) offers the update within the hour (GET /api/board/download/latest/<staff|school>).
 *
 * Run: `node backend/src/scripts/releaseBoard.js --session CC-YYYYMMDD-abcd [--src <folder with package.py>] [--dry-run]`
 *   --src defaults to ~/.claude/tab-board. Use a snapshot folder when the live source holds another tab's unfinished work.
 *
 * Output: backend/public/board/{tab-board-intern.vsix, tab-board-school.vsix, manifest.json, manifest-school.json}, then the
 * exact `git add` line to commit them. It never commits, pushes or deploys. It also rebuilds Ali's own full build locally (see
 * buildFull), so his board offers the same Update everyone else gets.
 *
 * Failure modes: a build or check fails, or the source's version changes during the build (nothing is copied; exit 1); the
 * version is not above the published one (refused before building; exit 1); re-run after a finished release (no-op; exit 0);
 * a run stopped between the copies (the manifests are written last, so a re-run releases again cleanly).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { CHANNELS, decide, manifestFor, fixtureVersion } = require('./lib/boardRelease');
const FIXTURE = path.join(__dirname, '..', 'routes', '__tests__', 'fixtures', 'board-library', 'SOURCE.json');

const REPO = path.resolve(__dirname, '..', '..', '..');
const OUT = path.join(REPO, 'backend', 'public', 'board');
const STEP_MS = 5 * 60 * 1000;

function arg(name) {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
}

function fail(msg) {
  console.error('releaseBoard: ' + msg);
  process.exit(1);
}

const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } }; // missing = first release
const readFile = (p) => (fs.existsSync(p) ? fs.readFileSync(p) : null);
const versionOf = (src) => (readJson(path.join(src, 'extension', 'package.json')) || {}).version;

function run(cmd, args, cwd) {
  console.log(`> ${cmd} ${args.join(' ')}`);
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', timeout: STEP_MS });
  if (r.error || r.status !== 0) fail(`${cmd} ${args.join(' ')} failed (${r.error ? r.error.message : 'exit ' + r.status}); nothing was copied`);
}

/**
 * Ali's own (full) build, rebuilt on every release (1.73.4, Ali 2026-12-10: "As I make changes, I want to see the same update
 * button everyone else will see"). package.py writes ~/.synapse/full-release.json, which his board reads every 2 minutes to
 * offer Update. Never published, never committed. Older source trees without checkFullVsix.js are skipped. A failure here
 * only warns: the staff and school release above is already complete and correct on its own.
 */
function buildFull(src) {
  if (!fs.existsSync(path.join(src, 'checkFullVsix.js'))) { console.log('full build: this source has no checkFullVsix.js, skipped'); return; }
  for (const [cmd, args] of [['python', ['package.py']], ['node', ['checkFullVsix.js']]]) {
    console.log(`> ${cmd} ${args.join(' ')}`);
    const r = spawnSync(cmd, args, { cwd: src, stdio: 'inherit', timeout: STEP_MS });
    if (r.error || r.status !== 0) { console.warn(`WARNING: your own build did not finish (${cmd} ${args.join(' ')}), so your board will not offer this version yet. Staff and school are unaffected.`); return; }
  }
}

function main() {
  const session = arg('--session');
  const src = path.resolve(arg('--src') || path.join(os.homedir(), '.claude', 'tab-board'));
  const dry = process.argv.includes('--dry-run');
  if (!session) fail('--session CC-YYYYMMDD-abcd is required (it is written into both manifests)');
  if (!fs.existsSync(path.join(src, 'package.py'))) fail(`no package.py in ${src}`);
  const version = versionOf(src);

  const todo = [];
  for (const c of CHANNELS) {
    let what;
    try { what = decide(version, readJson(path.join(OUT, c.manifest)), readFile(path.join(OUT, c.file))); } catch (e) { fail(e.message); }
    console.log(`${c.name}: ${what === 'already' ? `${version} is already published` : `release ${version}`}`);
    if (what === 'release') todo.push(c);
  }
  if (todo.length) manifestFor(todo[0], version, Buffer.alloc(1), 'x', session); // the session is checked before anything is built
  if (dry) { console.log('--dry-run: stopping before the build.'); return; }
  if (!todo.length) { console.log('Nothing to publish; rebuilding your own copy only.'); buildFull(src); return; }

  for (const c of todo) { run('python', ['package.py', c.flag], src); run('node', [c.check], src); }
  if (versionOf(src) !== version) fail(`extension/package.json changed during the build (${version} -> ${versionOf(src)}); nothing was copied, run it again`);

  const built = todo.map((c) => ({ c, bytes: fs.readFileSync(path.join(src, c.file)) }));
  for (const { c, bytes } of built) fs.writeFileSync(path.join(OUT, c.file), bytes);
  for (const { c, bytes } of built) fs.writeFileSync(path.join(OUT, c.manifest), JSON.stringify(manifestFor(c, version, bytes, path.basename(src), session), null, 2) + '\n');

  const extra = [];
  const source = readJson(FIXTURE);
  if (source) { // keeps libraryEndToEnd's copies tied to the version they match (lib/boardRelease.fixtureVersion)
    const { next, differ } = fixtureVersion(source, version, (f) => readFile(path.join(src, 'extension', f)));
    if (next) { fs.writeFileSync(FIXTURE, JSON.stringify(next, null, 2) + '\n'); extra.push(path.relative(REPO, FIXTURE).split(path.sep).join('/')); }
    else console.warn(`WARNING: fixtures/board-library no longer matches this release (${differ.join(', ')}); re-copy them and their SHA-256 into SOURCE.json, or libraryEndToEnd fails.`);
  }
  buildFull(src);
  const paths = built.flatMap(({ c }) => [c.file, c.manifest].map((f) => path.relative(REPO, path.join(OUT, f)).split(path.sep).join('/')));
  console.log(`\nReleased ${version}. Commit exactly these, open the PR, and deploy the backend after it merges:\n  git add ${paths.concat(extra).join(' ')}`);
}

main();
