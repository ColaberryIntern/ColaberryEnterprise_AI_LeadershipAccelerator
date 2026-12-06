/**
 * The decisions behind a SYNAPSE board release (releaseBoard.js; CC-20261201-4x3a). Pure: no network, no shell.
 *
 * Boards update themselves only to a NEWER version (selfupdate.js in the extension), so a version number is never reused:
 * a release whose version is not above the published one is refused, unless it is already published exactly (the committed
 * file matches its manifest), which makes re-running a finished release a no-op.
 */
const crypto = require('crypto');

const SEMVER = /^\d+\.\d+\.\d+$/;
const SESSION = /^CC-\d{8}-[A-Za-z0-9]{4}$/;
const CHANNELS = [
  { name: 'staff', flag: '--intern', check: 'checkInternVsix.js', file: 'tab-board-intern.vsix', manifest: 'manifest.json' },
  { name: 'school', flag: '--school', check: 'checkSchoolVsix.js', file: 'tab-board-school.vsix', manifest: 'manifest-school.json' },
];

/** a > b for x.y.z versions. */
function newer(a, b) {
  const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/**
 * What to do for one channel. version: the build's; current: its committed manifest (or null); committed: the committed file's
 * bytes (or null). Returns 'release' | 'already', or throws an Error whose message says why and what to do.
 */
function decide(version, current, committed) {
  if (!SEMVER.test(String(version))) throw new Error(`the build's version "${version}" is not x.y.z`);
  if (!current) return 'release';
  if (newer(version, current.version)) return 'release';
  if (version === current.version && committed && committed.length === current.bytes && sha256(committed) === current.sha256) return 'already';
  throw new Error(`${current.file} ${current.version} is already published; bump extension/package.json above it (boards only update to a newer version, so a number is never reused)`);
}

/** The committed manifest for a built file. builtBy names the source folder by its last part only: the repo is public. */
function manifestFor(channel, version, bytes, source, session) {
  if (!SESSION.test(String(session))) throw new Error('--session must look like CC-YYYYMMDD-abcd');
  return {
    file: channel.file,
    version,
    sha256: sha256(bytes),
    bytes: bytes.length,
    builtBy: `python package.py ${channel.flag} (source folder ${source}), checked by ${channel.check}; released by backend/src/scripts/releaseBoard.js`,
    session,
  };
}

/**
 * libraryEndToEnd.integration.test.ts keeps byte copies of some board modules (fixtures/board-library, SOURCE.json) and requires
 * SOURCE.boardVersion to equal the published version. source: SOURCE.json; read(name): that file from the release's extension
 * folder, or null. Returns the SOURCE.json to write when every copy (except heldBack ones) is still identical to the release,
 * else null with the files that differ, so the copies are never claimed for a version they did not come from.
 */
function fixtureVersion(source, version, read) {
  const held = new Set(Object.keys(source.heldBack || {}));
  const differ = Object.entries(source.files || {}).filter(([f, sha]) => !held.has(f) && (() => { const b = read(f); return !b || sha256(b) !== sha; })()).map(([f]) => f);
  return differ.length ? { next: null, differ } : { next: { ...source, boardVersion: version }, differ };
}

module.exports = { CHANNELS, newer, decide, manifestFor, fixtureVersion, sha256, SESSION };
