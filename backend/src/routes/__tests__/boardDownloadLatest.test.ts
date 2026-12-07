jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
jest.mock('../../services/board/boardSessionService', () => ({ verifyBoardToken: jest.fn(), startSignIn: jest.fn(), verifySignIn: jest.fn(), sqlBoardSessionStore: {} }));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: jest.fn() }));
jest.mock('../../services/board/boardPresence', () => ({ liveCount: jest.fn(), checkIn: jest.fn(), reposFor: jest.fn() }));
jest.mock('../../services/board/boardGovService', () => ({ govContractsFor: jest.fn() }));

import fs from 'fs';
import path from 'path';
import express from 'express';
import request from 'supertest';
import router, { setBoardReady } from '../boardRoutes';
import { BUILDS, CHANNELS, DOWNLOAD_DIR } from '../board/boardDownloadRoutes';

/**
 * CC-20261201-4x3a: the boards check GET /api/board/download/latest/<staff|school> to offer an update. It answers exactly the
 * committed manifest's file, version, hash and size (the extension refuses any other shape), with no session, and never
 * the manifest's builtBy or session notes.
 */
const app = express();
app.use(express.json());
app.use(router);
app.use((_req, res) => { res.status(418).json({ error: 'fell through' }); });

const read = (f: string) => JSON.parse(fs.readFileSync(path.join(DOWNLOAD_DIR, f), 'utf8'));
let errSpy: jest.SpyInstance;
beforeEach(() => { setBoardReady(false); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => { errSpy.mockRestore(); jest.restoreAllMocks(); });

describe('GET /api/board/download/latest/:channel', () => {
  it.each([['staff', 'manifest.json'], ['school', 'manifest-school.json']])('%s answers its committed manifest, before sign-in and before the board is ready', async (channel, file) => {
    const m = read(file);
    const res = await request(app).get('/api/board/download/latest/' + channel);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ file: m.file, version: m.version, sha256: m.sha256, bytes: m.bytes });
    expect(res.headers['cache-control']).toBe('no-cache');
    expect(fs.statSync(path.join(DOWNLOAD_DIR, m.file)).size).toBe(m.bytes);
  });

  it('each channel names its own build', () => {
    expect(CHANNELS).toEqual({ staff: 'tab-board-intern.vsix', school: 'tab-board-school.vsix' });
    for (const f of Object.values(CHANNELS)) expect(Object.keys(BUILDS)).toContain(f);
  });

  it.each(['full', 'Staff', 'manifest.json', '..%2Fmanifest.json'])('an unknown channel (%s) is 404', async (channel) => {
    const res = await request(app).get('/api/board/download/latest/' + channel);
    expect(res.status).toBe(404);
  });

  it('a manifest that cannot be read is 503 DownloadMissing, logged, never a stack trace', async () => {
    const real = fs.readFileSync;
    jest.spyOn(fs, 'readFileSync').mockImplementation(((p: fs.PathOrFileDescriptor, ...a: unknown[]) => {
      if (String(p).endsWith('manifest.json')) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      return (real as (...x: unknown[]) => unknown)(p, ...a);
    }) as typeof fs.readFileSync);
    const res = await request(app).get('/api/board/download/latest/staff');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: expect.any(String), error_class: 'DownloadMissing' });
    expect(JSON.stringify(res.body)).not.toMatch(/ENOENT|at /);
  });

  it('a manifest whose file is missing is 503 DownloadMissing', async () => {
    const real = fs.existsSync;
    jest.spyOn(fs, 'existsSync').mockImplementation((p: fs.PathLike) => (String(p).endsWith('tab-board-school.vsix') ? false : real(p)));
    const res = await request(app).get('/api/board/download/latest/school');
    expect(res.status).toBe(503);
    expect(res.body.error_class).toBe('DownloadMissing');
  });
});
