import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import sharp from 'sharp';
import { env } from '../../../config/env';
import { CONNECT_UPLOAD_TMP_DIR, storeCapture } from '../../../config/connectUpload';
import { mountSynapseConnect } from '../../../services/synapseConnect/mount';
import type { Deps } from '../../../services/synapseConnect/leadSourceService';
import { memoryStore } from '../../../services/synapseConnect/__tests__/memoryLeadSourceStore';
import { memoryContactDeps } from '../../../services/synapseConnect/__tests__/memoryContactDeps';
import { AUDIO_REF, PHOTO_REF, saveCapture } from '../../../services/synapseConnect/contactService';
import { emptyExtraction } from '../../../services/synapseConnect/cardExtractor';
import { emptyContact } from '../../../services/synapseConnect/voiceContact';
import { createConnectAdminRouter } from '../connectRoutes';
import { captureRef, centralMidnight, type CaptureDeps } from '../connectCaptureRoutes';

/** SC5.5 backend: the capture upload and today's counts through the real guards, real multer config and real storage. */
const ALI_ID = '11111111-1111-4111-8111-111111111111';
const token = (claims: object) => `Bearer ${jwt.sign({ sub: ALI_ID, email: 'ali@colaberry.com', role: 'super_admin', ...claims }, env.jwtSecret)}`;
const ALI = token({});
const NOT_ALLOWED = token({ sub: '33333333-3333-4333-8333-333333333333', email: 'ram@colaberry.com', role: 'admin', mgmt_role: 'admin' });
const NO_SECTION = token({ role: 'admin', mgmt_role: 'marketing' });
const CAPTURES = '/api/admin/connect/captures';

/**
 * SC5.6: this suite counts files in the upload temp area, and other suites (and the integration tier) upload into the
 * same OS temp folder in parallel workers, so a shared count raced (seen: before 1, after 0). Each run of this file gets
 * its own temp folder; `os.tmpdir()` is read when connectUpload loads, so the mock must be hoisted above the imports.
 */
jest.mock('os', () => {
  const real = jest.requireActual('os');
  const own = jest.requireActual('fs').mkdtempSync(jest.requireActual('path').join(real.tmpdir(), 'sc55-tmp-'));
  const mocked = { ...real, tmpdir: () => own };
  return { ...mocked, default: mocked, __esModule: true };
});
afterAll(() => { fs.rmSync(os.tmpdir(), { recursive: true, force: true }); });

let dir = '';
let jpeg: Buffer;
const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(64, 1)]);

function appWith(over: Partial<CaptureDeps> = {}, enabled = true) {
  const calls: Array<[string, string]> = [];
  const captureDeps: CaptureDeps = {
    store: (p) => storeCapture(p, dir),
    extract: async (p) => { calls.push(['extract', p]); return { ...emptyExtraction('daily_cap') }; },
    transcribe: async (p) => { calls.push(['transcribe', p]); return { kind: 'transcript', text: 'Met at the expo.', seconds: 3, editable: true }; },
    voiceOnly: async (p) => { calls.push(['voice', p]); return { note: { kind: 'transcript', text: 'I met Kai Lund.', seconds: 3, editable: true }, contact: emptyContact('daily_cap') }; },
    today: async () => ({ source: 'Expo hall', connections: 4, sent: 1, interested: 0 }),
    uploadsDir: () => dir,
    ...over,
  };
  const deps: Deps = { store: memoryStore(), now: () => new Date('2026-12-28T18:00:00Z'), code: () => 'cod222' };
  const app = express();
  app.use(express.json());
  mountSynapseConnect(app, { adminRouter: createConnectAdminRouter(deps, memoryContactDeps().deps, captureDeps) }, enabled);
  app.use((_req, res) => { res.status(404).json({ error: 'Not found' }); });
  return { app, calls };
}
const tmpCount = () => (fs.existsSync(CONNECT_UPLOAD_TMP_DIR) ? fs.readdirSync(CONNECT_UPLOAD_TMP_DIR).length : 0);
const files = (sub: string) => (fs.existsSync(path.join(dir, sub)) ? fs.readdirSync(path.join(dir, sub)) : []);

let spies: jest.SpyInstance[] = [];
beforeAll(async () => { jpeg = await sharp({ create: { width: 600, height: 340, channels: 3, background: '#eee' } }).jpeg().toBuffer(); });
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc55-uploads-'));
  delete process.env.SYNAPSE_CONNECT_OPERATORS;
  spies = (['log', 'warn', 'error'] as const).map((k) => jest.spyOn(console, k).mockImplementation(() => undefined));
});
afterEach(() => { spies.forEach((s) => s.mockRestore()); fs.rmSync(dir, { recursive: true, force: true }); });

describe('auth matrix', () => {
  const routes: Array<['get' | 'post', string]> = [['post', `${CAPTURES}?mode=card`], ['get', '/api/admin/connect/today']];
  it.each(routes)('%s %s: 401, 403 off the allowlist, 403 without the section, 404 with the flag off', async (m, p) => {
    expect((await request(appWith().app)[m](p)).status).toBe(401);
    expect((await request(appWith().app)[m](p).set('Authorization', NOT_ALLOWED)).status).toBe(403);
    expect((await request(appWith().app)[m](p).set('Authorization', NO_SECTION)).status).toBe(403);
    expect((await request(appWith({}, false).app)[m](p).set('Authorization', ALI)).status).toBe(404);
  });
});

describe('POST /captures', () => {
  it('card: the photo is stored without metadata and read; the reply carries a relative file reference only', async () => {
    const { app, calls } = appWith();
    const before = tmpCount();
    const r = await request(app).post(`${CAPTURES}?mode=card`).set('Authorization', ALI).attach('file', jpeg, 'card.jpg');
    expect(r.status).toBe(201);
    expect(r.body.mode).toBe('card');
    expect(r.body.file_ref).toMatch(PHOTO_REF);
    expect(r.body.file_ref).not.toContain(dir.replace(/\\/g, '/'));
    expect(r.body.extraction).toMatchObject({ source: 'empty', reason: 'daily_cap' });
    expect(calls).toEqual([['extract', path.join(dir, ...r.body.file_ref.split('/'))]]);
    expect(files('photos')).toHaveLength(1);
    expect(tmpCount()).toBe(before);
  });

  it('note: the recording is stored and transcribed; voice: the contact comes back too', async () => {
    const { app, calls } = appWith();
    const n = await request(app).post(`${CAPTURES}?mode=note`).set('Authorization', ALI).attach('file', WEBM, 'note.webm');
    expect(n.status).toBe(201);
    expect(n.body).toMatchObject({ mode: 'note', note: { kind: 'transcript', text: 'Met at the expo.' } });
    expect(n.body.file_ref).toMatch(AUDIO_REF);
    const v = await request(app).post(`${CAPTURES}?mode=voice`).set('Authorization', ALI).attach('file', WEBM, 'note.webm');
    expect(v.body).toMatchObject({ mode: 'voice', contact: { reason: 'daily_cap', missing: expect.arrayContaining(['company']) } });
    expect(calls.map((c) => c[0])).toEqual(['transcribe', 'voice']);
  });

  it('a photo sent as a note, or a recording as a card, is 415 and nothing is kept', async () => {
    const { app, calls } = appWith();
    expect((await request(app).post(`${CAPTURES}?mode=note`).set('Authorization', ALI).attach('file', jpeg, 'x.jpg')).status).toBe(415);
    expect((await request(app).post(`${CAPTURES}?mode=card`).set('Authorization', ALI).attach('file', WEBM, 'x.webm')).status).toBe(415);
    expect(files('photos')).toHaveLength(0);
    expect(files('audio').flatMap((d) => fs.readdirSync(path.join(dir, 'audio', d)))).toHaveLength(0);
    expect(calls).toHaveLength(0);
  });

  it('a renamed text file is 415, a missing mode or file is 400, and the temp area is left empty', async () => {
    const { app } = appWith();
    const before = tmpCount();
    expect((await request(app).post(`${CAPTURES}?mode=card`).set('Authorization', ALI).attach('file', Buffer.from('hello'), 'card.jpg')).status).toBe(415);
    expect((await request(app).post(CAPTURES).set('Authorization', ALI).attach('file', jpeg, 'card.jpg')).status).toBe(400);
    expect((await request(app).post(`${CAPTURES}?mode=card`).set('Authorization', ALI)).status).toBe(400);
    expect((await request(app).post(`${CAPTURES}?mode=selfie`).set('Authorization', ALI).attach('file', jpeg, 'card.jpg')).status).toBe(400);
    expect(tmpCount()).toBe(before);
  });

  it('over 25 MB is 413 and the partial temp file is removed', async () => {
    const { app } = appWith();
    const before = tmpCount();
    const big = Buffer.alloc(25 * 1024 * 1024 + 1, 0xff);
    const r = await request(app).post(`${CAPTURES}?mode=card`).set('Authorization', ALI).attach('file', big, 'big.jpg');
    expect(r.status).toBe(413);
    expect(tmpCount()).toBe(before);
  });

  it('an unexpected failure is a 500 with no detail', async () => {
    const { app } = appWith({ extract: async () => { throw new Error('socket hang up'); } });
    const r = await request(app).post(`${CAPTURES}?mode=card`).set('Authorization', ALI).attach('file', jpeg, 'card.jpg');
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toContain('socket');
  });
});

describe('GET /today and file references', () => {
  it("today's counts for the active source", async () => {
    const r = await request(appWith().app).get('/api/admin/connect/today').set('Authorization', ALI);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ source: 'Expo hall', connections: 4, sent: 1, interested: 0 });
  });
  it('centralMidnight: Central midnight in winter (UTC-6), summer (UTC-5), late evening, and on both daylight-saving days', () => {
    const at = (iso: string) => centralMidnight(new Date(iso)).toISOString();
    expect(at('2027-01-15T18:00:00Z')).toBe('2027-01-15T06:00:00.000Z');
    expect(at('2027-07-15T18:00:00Z')).toBe('2027-07-15T05:00:00.000Z');
    expect(at('2027-01-16T05:30:00Z')).toBe('2027-01-15T06:00:00.000Z'); // 23:30 Central on the 15th
    expect(at('2027-03-14T15:00:00Z')).toBe('2027-03-14T06:00:00.000Z'); // spring forward: midnight was still CST
    expect(at('2027-11-07T15:00:00Z')).toBe('2027-11-07T05:00:00.000Z'); // fall back: midnight was still CDT
    expect(at('2027-01-15T06:00:00Z')).toBe('2027-01-15T06:00:00.000Z'); // exactly midnight
  });

  it('captureRef is relative with forward slashes', () => {
    expect(captureRef(path.join('/vol', 'photos', 'a.jpg'), '/vol')).toBe('photos/a.jpg');
  });
  it('a contact refuses any photo or audio path that is not a capture reference', async () => {
    const m = memoryContactDeps();
    const base = { capture_id: 'cap-ref-0001', method: 'card_photo', fields: { name: 'Kai Lund' } };
    for (const bad of ['/etc/passwd', '../photos/00000000-0000-4000-8000-000000000001.jpg', 'photos/x.jpg', 'C:/uploads/photos/a.jpg']) {
      await expect(saveCapture({ ...base, photo_path: bad }, null, m.deps)).rejects.toMatchObject({ status: 400 });
    }
    await expect(saveCapture({ ...base, audio_path: 'audio/00000000-0000-4000-8000-000000000001/note.exe' }, null, m.deps)).rejects.toMatchObject({ status: 400 });
    const ok = await saveCapture({ ...base, photo_path: 'photos/00000000-0000-4000-8000-000000000001.jpg', audio_path: 'audio/00000000-0000-4000-8000-000000000002/note.webm' }, null, m.deps);
    expect(ok.created).toBe(true);
  });
});
