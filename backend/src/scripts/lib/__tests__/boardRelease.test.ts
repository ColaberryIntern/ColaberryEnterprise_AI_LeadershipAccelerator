/* eslint-disable */
// The release rules for the SYNAPSE board (CC-20261201-4x3a): versions only go up, a finished release re-runs as a no-op,
// and the committed manifest names no private path (the repo is public).
import crypto from 'crypto';
const { CHANNELS, newer, decide, manifestFor, fixtureVersion } = require('../boardRelease');

const bytes = Buffer.from('vsix bytes');
const hash = crypto.createHash('sha256').update(bytes).digest('hex');
const published = { file: 'tab-board-intern.vsix', version: '1.68.2', sha256: hash, bytes: bytes.length };

describe('newer', () => {
  it('compares numerically', () => {
    expect(newer('1.68.3', '1.68.2')).toBe(true);
    expect(newer('1.10.0', '1.9.9')).toBe(true);
    expect(newer('1.68.2', '1.68.2')).toBe(false);
    expect(newer('1.67.9', '1.68.0')).toBe(false);
  });
});

describe('decide', () => {
  it('releases a newer version, or the first one', () => {
    expect(decide('1.68.3', published, bytes)).toBe('release');
    expect(decide('1.68.3', null, null)).toBe('release');
  });
  it('a finished release is a no-op when re-run', () => {
    expect(decide('1.68.2', published, bytes)).toBe('already');
  });
  it('refuses to reuse or go below a published version', () => {
    expect(() => decide('1.68.2', published, Buffer.from('other bytes'))).toThrow(/bump extension\/package.json/);
    expect(() => decide('1.68.2', published, null)).toThrow(/already published/);
    expect(() => decide('1.68.1', published, bytes)).toThrow(/already published/);
  });
  it('refuses a version that is not x.y.z', () => {
    for (const v of [undefined, '', '1.68', 'v1.68.3']) expect(() => decide(v, published, bytes)).toThrow(/not x\.y\.z/);
  });
});

describe('manifestFor', () => {
  it('matches the shape the download route and the boards check, and is idempotent', () => {
    const m = manifestFor(CHANNELS[0], '1.68.3', bytes, 'tb-1683', 'CC-20261201-4x3a');
    expect(m).toEqual({ file: 'tab-board-intern.vsix', version: '1.68.3', sha256: hash, bytes: bytes.length, builtBy: expect.stringContaining('tb-1683'), session: 'CC-20261201-4x3a' });
    expect(manifestFor(CHANNELS[0], '1.68.3', bytes, 'tb-1683', 'CC-20261201-4x3a')).toEqual(m);
    expect(manifestFor(CHANNELS[1], '1.68.3', bytes, 'x', 'CC-20261201-4x3a').file).toBe('tab-board-school.vsix');
  });
  it('names only the folder, never a home path', () => {
    expect(manifestFor(CHANNELS[0], '1.68.3', bytes, 'tab-board', 'CC-20261201-4x3a').builtBy).not.toMatch(/[\\/]Users[\\/]|C:/);
  });
  it('refuses a missing or malformed session', () => {
    for (const s of [undefined, '', 'CC-2026-x', 'CC-20261201-4x3a; rm']) expect(() => manifestFor(CHANNELS[0], '1.68.3', bytes, 'x', s)).toThrow(/--session/);
  });
  it('each channel pairs its build flag, safety check, file and manifest', () => {
    expect(CHANNELS.map((c: any) => [c.name, c.flag, c.check, c.file, c.manifest])).toEqual([
      ['staff', '--intern', 'checkInternVsix.js', 'tab-board-intern.vsix', 'manifest.json'],
      ['school', '--school', 'checkSchoolVsix.js', 'tab-board-school.vsix', 'manifest-school.json'],
    ]);
  });
});

describe('fixtureVersion', () => {
  const a = Buffer.from('a'), b = Buffer.from('b');
  const source = { boardVersion: '1.68.2', files: { 'x.js': crypto.createHash('sha256').update(a).digest('hex'), 'held.js': 'f'.repeat(64) }, heldBack: { 'held.js': '1.49.0 bytes', why: 'mid-change' } };
  it('moves the version when every copy still matches the release (held-back copies excepted)', () => {
    const r = fixtureVersion(source, '1.68.3', (f: string) => (f === 'x.js' ? a : null));
    expect(r).toEqual({ next: { ...source, boardVersion: '1.68.3' }, differ: [] });
  });
  it('never claims copies for a version they did not come from', () => {
    expect(fixtureVersion(source, '1.68.3', () => b)).toEqual({ next: null, differ: ['x.js'] });
    expect(fixtureVersion(source, '1.68.3', () => null)).toEqual({ next: null, differ: ['x.js'] });
  });
});

describe('releaseBoard.js', () => {
  // CC-20261205-sch1: a literal line break inside a string (1461479a9) stopped the one-command release from parsing at all.
  // Nothing imports the script, so only this check catches a syntax break before someone tries to release.
  it('parses', () => {
    const { spawnSync } = require('child_process');
    const path = require('path');
    const r = spawnSync(process.execPath, ['--check', path.join(__dirname, '..', '..', 'releaseBoard.js')], { encoding: 'utf8', timeout: 30000 });
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });
});
