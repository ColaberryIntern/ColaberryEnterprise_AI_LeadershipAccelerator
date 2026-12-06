jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
jest.mock('../../services/board/boardSessionService', () => ({ verifyBoardToken: jest.fn(), startSignIn: jest.fn(), verifySignIn: jest.fn(), sqlBoardSessionStore: {} }));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: jest.fn() }));
jest.mock('../../services/board/boardPresence', () => ({ liveCount: jest.fn(), checkIn: jest.fn(), reposFor: jest.fn() }));
jest.mock('../../services/board/boardGovService', () => ({ govContractsFor: jest.fn() }));

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express from 'express';
import request from 'supertest';
import router, { setBoardReady } from '../boardRoutes';
import { BUILDS, DOWNLOAD_DIR } from '../board/boardDownloadRoutes';
import { schoolDownloadPage } from '../board/boardSchoolDownloadPage';
import { entries } from './fixtures/vsixZip';

/**
 * SE3.1 (CC-20261205-sch1): the committed SYNAPSE School build is the one manifest-school.json names, is the School
 * flavor with its own entry point and no staff file, and the public School page and download serve exactly it. The
 * starter installers fetch the same address the route serves. The intern download is unchanged (boardDownloadRoutes.test).
 */
const app = express();
app.use(express.json());
app.use(router);
app.use((_req, res) => { res.status(418).json({ error: 'fell through' }); });

const manifest = JSON.parse(fs.readFileSync(path.join(DOWNLOAD_DIR, 'manifest-school.json'), 'utf8'));
const vsix = fs.readFileSync(path.join(DOWNLOAD_DIR, 'tab-board-school.vsix'));
const zip = entries(vsix);
const names = zip.map((e) => e.name);
const asBuffer = (r: request.Test) => r.buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (x: Buffer) => c.push(x)); res.on('end', () => cb(null, Buffer.concat(c))); });

let errSpy: jest.SpyInstance;
beforeEach(() => { setBoardReady(false); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => errSpy.mockRestore());

describe('the committed School build', () => {
  it('matches manifest-school.json (file, sha256, size, version)', () => {
    expect(manifest.file).toBe('tab-board-school.vsix');
    expect(crypto.createHash('sha256').update(vsix).digest('hex')).toBe(manifest.sha256);
    expect(vsix.length).toBe(manifest.bytes);
    const pkg = JSON.parse(zip.find((e) => e.name === 'extension/package.json')!.data.toString('utf8'));
    expect([pkg.version, pkg.main]).toEqual([manifest.version, './schoolext.js']);
  });
  it('is the School flavor and carries no staff file (the same rules as checkSchoolVsix.js)', () => {
    expect(JSON.parse(zip.find((e) => e.name === 'extension/flavor.json')!.data.toString('utf8'))).toEqual({ flavor: 'school' });
    const staff = /^extension\/(extension|view|connect|entconnectwire|connstatus|mail|liveinbox|work|workwire|worksource|worklist|workview)\.js$|^extension\/(inbox|gmail|strat|eintake)[a-z]*\.js$|^extension\/lib(review|reviewpage|decide|global|globalview|globalprompts)\.js$/;
    expect(names.filter((n) => staff.test(n))).toEqual([]);
    for (const m of ['extension/schoolext.js', 'extension/schoolconnect.js', 'extension/schoollibrary.js', 'extension/schoolcampus.js']) expect(names).toContain(m);
  });
  it('names no internal repository, production box or personal address', () => {
    const text = zip.filter((e) => /\.(js|json|md|ps1)$/.test(e.name)).map((e) => e.data.toString('utf8')).join('\n');
    expect(text).not.toMatch(/ColaberryIntern|95\.216\.199\.47|ssh root@|ali@colaberry\.com|17454835/);
  });
});

describe('GET /api/board/download/school and the School file', () => {
  it('serves the School page with no sign-in: the download link, both starters, the hash; no script, no "free"', async () => {
    const r = await request(app).get('/api/board/download/school');
    expect(r.status).toBe(200); expect(r.type).toBe('text/html');
    for (const t of ['SYNAPSE', 'School edition', '/api/board/download/tab-board-school.vsix/', '/api/board/download/install-windows.ps1/', '/api/board/download/install-mac.sh/', manifest.sha256, 'Open in VS Code']) expect(r.text).toContain(t);
    expect(r.text).not.toMatch(/<script| on[a-z]+="|\bfree\b|ColaberryIntern|[a-z0-9._%+-]@colaberry/i);
  });
  it('serves exactly the School file, with or without the trailing "/" the starters use, as an attachment with its hash', async () => {
    for (const p of ['/api/board/download/tab-board-school.vsix', '/api/board/download/tab-board-school.vsix/']) {
      const r = await asBuffer(request(app).get(p));
      expect([p, r.status, r.headers['content-disposition'], r.headers['x-content-sha256']]).toEqual([p, 200, 'attachment; filename="tab-board-school.vsix"', manifest.sha256]);
      expect(crypto.createHash('sha256').update(r.body as Buffer).digest('hex')).toBe(manifest.sha256);
    }
    for (const p of ['/api/board/download/manifest-school.json', '/api/board/download/tab-board-School.vsix', '/api/board/download/hasOwnProperty']) expect((await request(app).get(p)).status).toBe(404);
  });
  it('the starters download the address this route serves', () => {
    for (const f of ['install-windows.ps1', 'install-mac.sh']) expect(fs.readFileSync(path.join(DOWNLOAD_DIR, 'site', f), 'utf8')).toContain('/api/board/download/tab-board-school.vsix/');
  });
  it('the intern download still serves the intern file (one manifest per build)', async () => {
    expect(BUILDS).toEqual({ 'tab-board-intern.vsix': 'manifest.json', 'tab-board-school.vsix': 'manifest-school.json' });
    const r = await request(app).get('/api/board/download/tab-board-intern.vsix');
    expect([r.status, r.headers['content-disposition']]).toEqual([200, 'attachment; filename="tab-board-intern.vsix"']);
  });
});

describe('School download failure paths', () => {
  it('the School file missing from the image: both School routes answer 503 DownloadMissing and log it; the intern ones still work', async () => {
    const real = fs.existsSync;
    const spy = jest.spyOn(fs, 'existsSync').mockImplementation((p) => (String(p).endsWith('tab-board-school.vsix') ? false : real(p)));
    try {
      for (const p of ['/api/board/download/school', '/api/board/download/tab-board-school.vsix']) {
        errSpy.mockClear();
        const r = await request(app).get(p);
        expect([p, r.status, r.body.error_class]).toEqual([p, 503, 'DownloadMissing']);
        expect(errSpy.mock.calls.map((c) => String(c[0])).join(' ')).toContain('board_download_file_missing');
      }
      expect((await request(app).get('/api/board/download')).status).toBe(200);
    } finally { spy.mockRestore(); }
  });
  it('a School manifest that names another build fails its literal schema (503, logged), never served', async () => {
    const real = fs.readFileSync;
    const spy = jest.spyOn(fs, 'readFileSync').mockImplementation(((p: fs.PathOrFileDescriptor, o?: unknown) => (String(p).endsWith('manifest-school.json') ? JSON.stringify({ ...manifest, file: 'tab-board-intern.vsix' }) : (real as (a: unknown, b?: unknown) => unknown)(p, o))) as typeof fs.readFileSync);
    try {
      const r = await request(app).get('/api/board/download/tab-board-school.vsix');
      expect([r.status, r.body.error_class]).toEqual([503, 'DownloadMissing']);
      expect(errSpy.mock.calls.map((c) => String(c[0])).join(' ')).toContain('board_download_manifest_missing');
    } finally { spy.mockRestore(); }
  });
  it('escapes manifest values on the page', () => {
    expect(schoolDownloadPage({ version: '<b>1', sha256: '"x', bytes: 2048 })).toContain('&lt;b&gt;1');
    expect(schoolDownloadPage({ version: '1', sha256: '"x', bytes: 2048 })).toContain('&quot;x');
  });
});
