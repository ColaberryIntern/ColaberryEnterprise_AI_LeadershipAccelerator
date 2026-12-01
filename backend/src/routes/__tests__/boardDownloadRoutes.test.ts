jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
jest.mock('../../services/board/boardSessionService', () => ({ verifyBoardToken: jest.fn(), startSignIn: jest.fn(), verifySignIn: jest.fn(), sqlBoardSessionStore: {} }));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: jest.fn() }));
jest.mock('../../services/board/boardGovService', () => ({ govContractsFor: jest.fn() }));

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import express from 'express';
import request from 'supertest';
import router, { setBoardReady } from '../boardRoutes';
import { DOWNLOAD_DIR } from '../board/boardDownloadRoutes';

/**
 * TB5.1 + TB5.3 (CC-20261130-u0st): the committed intern .vsix is the one the manifest names, carries no Ali-only file and
 * no personal id or address, and the public download serves exactly it, before sign-in, even before the board is ready.
 */
const app = express();
app.use(express.json());
app.use(router);
app.use((_req, res) => { res.status(418).json({ error: 'fell through' }); });

const manifest = JSON.parse(fs.readFileSync(path.join(DOWNLOAD_DIR, 'manifest.json'), 'utf8'));
const vsix = fs.readFileSync(path.join(DOWNLOAD_DIR, manifest.file));

/** Minimal zip reader (central directory; stored or deflated). */
function entries(buf: Buffer): Array<{ name: string; data: Buffer }> {
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out: Array<{ name: string; data: Buffer }> = [];
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
    const raw = buf.subarray(start, start + csize);
    out.push({ name, data: method === 8 ? zlib.inflateRawSync(raw) : raw });
    p += 46 + nlen + xlen + clen;
  }
  return out;
}

let errSpy: jest.SpyInstance;
beforeEach(() => { setBoardReady(false); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => errSpy.mockRestore());

describe('the committed intern build', () => {
  const files = entries(vsix);
  it('matches its manifest (sha256 and size)', () => {
    expect(crypto.createHash('sha256').update(vsix).digest('hex')).toBe(manifest.sha256);
    expect(vsix.length).toBe(manifest.bytes);
  });
  it('is the intern flavor and contains no Ali-only module', () => {
    const names = files.map((f) => f.name);
    expect(JSON.parse(files.find((f) => f.name === 'extension/flavor.json')!.data.toString('utf8'))).toEqual({ flavor: 'intern' });
    // The same list as the extension's own checkInternVsix.js (the build-time gate), re-checked on what is committed.
    for (const bad of ['remote/', 'inboxwire.js', 'workwire.js', 'newbuild.js', 'mail.js', 'inbox.js', 'inboxactions.js', 'inboxsettings.js', 'worksource.js', 'work.js']) {
      expect(names.some((n) => n.startsWith('extension/' + bad))).toBe(false);
    }
    const pkg = JSON.parse(files.find((f) => f.name === 'extension/package.json')!.data.toString('utf8'));
    expect(pkg.version).toBe(manifest.version);
    expect(pkg.contributes.commands.map((c: { command: string }) => c.command)).not.toContain('tabBoard.newBuild');
  });
  it('ships the skills its buttons call, with the installer that never overwrites (Brief -> /brief-me)', () => {
    const names = files.map((f) => f.name);
    expect(names).toContain('extension/skillseed.js');
    const skill = files.find((f) => f.name === 'extension/skills/brief-me/SKILL.md');
    expect(skill).toBeDefined();
    const text = skill!.data.toString('utf8');
    expect(text.startsWith('---\nname: brief-me')).toBe(true);
    expect(text).toContain('Installed by the Tab Board');
    // The download is public. 1.28.2 bundled a personal skill whose examples described internal work, so the only
    // skill file allowed is the one written for interns.
    expect(names.filter((n) => n.startsWith('extension/skills/'))).toEqual(['extension/skills/brief-me/SKILL.md']);
    expect(files.find((f) => f.name === 'extension/extension.js')!.data.toString('utf8')).toContain("require('./skillseed').seedSkills(");
  });
  it('names no internal repository or project', () => {
    for (const f of files) {
      expect([f.name, /ColaberryIntern\/|Services Upgrade/i.test(f.data.toString('utf8'))]).toEqual([f.name, false]);
    }
  });
  it('tells people to sign in with the email they enrolled with, not a work email', () => {
    const wire = files.find((f) => f.name === 'extension/entwire.js')!.data.toString('utf8');
    expect(wire).toContain("placeHolder: 'The email you enrolled with'");
    expect(wire).not.toContain('you@colaberry.com');
  });
  it('carries no personal Basecamp id or personal address', () => {
    for (const f of files) {
      const text = f.data.toString('utf8');
      expect([f.name, /7463955|17454835|@gmail\.com|@hotmail\.com|@outlook\.com|ali\.muwwakkil@|alimuwwakkil@/i.test(text)]).toEqual([f.name, false]);
    }
  });
});

describe('GET /api/board/download', () => {
  it('serves the install page with no sign-in, even while the board is starting', async () => {
    const r = await request(app).get('/api/board/download');
    expect(r.status).toBe(200); expect(r.type).toBe('text/html');
    expect(r.text).toContain('Install from VSIX'); expect(r.text).toContain(manifest.sha256); expect(r.text).toContain('/api/board/download/tab-board-intern.vsix');
  });
  it('serves exactly the manifest file as an attachment with its hash; any other name is 404', async () => {
    const r = await request(app).get('/api/board/download/tab-board-intern.vsix').buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = []; res.on('data', (c: Buffer) => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(r.status).toBe(200);
    expect(r.headers['content-disposition']).toBe('attachment; filename="tab-board-intern.vsix"');
    expect(r.headers['x-content-sha256']).toBe(manifest.sha256);
    expect(crypto.createHash('sha256').update(r.body as Buffer).digest('hex')).toBe(manifest.sha256);
    for (const p of ['/api/board/download/tab-board.vsix', '/api/board/download/..%2F..%2F.env', '/api/board/download/manifest.json']) {
      expect((await request(app).get(p)).status).toBe(404);
    }
  });
});

describe('when the file is missing from the image', () => {
  it('both routes answer 503 DownloadMissing and log it; nothing else is served', async () => {
    const real = fs.existsSync;
    const spy = jest.spyOn(fs, 'existsSync').mockImplementation((p) => (String(p).endsWith('tab-board-intern.vsix') ? false : real(p)));
    try {
      for (const p of ['/api/board/download', '/api/board/download/tab-board-intern.vsix']) {
        errSpy.mockClear();
        const r = await request(app).get(p);
        expect(r.status).toBe(503); expect(r.body.error_class).toBe('DownloadMissing');
        expect(errSpy.mock.calls.map((c) => String(c[0])).join(' ')).toContain('board_download_file_missing'); // each route logs on its own
      }
    } finally { spy.mockRestore(); }
  });
});
