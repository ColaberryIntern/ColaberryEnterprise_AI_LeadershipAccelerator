import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import request from 'supertest';
import sharp from 'sharp';
import { CONNECT_UPLOAD_TMP_DIR, storeCapture } from '../../config/connectUpload';
import { emptyExtraction, type CardExtraction } from '../../services/synapseConnect/cardExtractor';
import { mountSynapseConnect } from '../../services/synapseConnect/mount';
import {
  CARD_PHOTO_PER_IP_HOUR, CARD_PHOTO_PER_SESSION, createAliCardPhotoRouter, publicFields, type CardPhotoDeps,
} from '../aliCardPhotoRoutes';

/**
 * SC5.5a: the visitor photographs their own card on /ali. Real multer config and real storage into a temp uploads
 * directory; the extractor is a fake (no model call). Nothing may remain on disk after any answer.
 */
const SESSION = '5e550000-0000-4000-8000-000000000001';
const OTHER = '5e550000-0000-4000-8000-000000000002';
const URL_FOR = (id: string) => `/api/ali/session/${id}/card-photo`;
const f = (value: string | null, confidence = 0.95) => ({ value, confidence, low: value !== null && confidence < 0.6 });
const READ: CardExtraction = {
  fields: { name: f('Priya Nair'), title: f('Director of Analytics'), company: f('Fabrikam Health', 0.4), email: f('priya@fabrikam.example'),
    phone: f('972-555-0199'), website: f('fabrikam.example'), address: f('1 Main St') },
  industry: { value: 'Healthcare', inferred: true }, city: { value: 'Dallas', inferred: true }, source: 'model', reason: null,
};

/**
 * SC5.6: this suite counts files in the upload temp area, and other suites (and the integration tier) upload into the
 * same OS temp folder in parallel workers, so a shared count raced (seen: before 1, after 0). Each run of this file gets
 * its own temp folder; `os.tmpdir()` is read when connectUpload loads, so the mock must be hoisted above the imports.
 */
jest.mock('os', () => {
  const real = jest.requireActual('os');
  const own = jest.requireActual('fs').mkdtempSync(jest.requireActual('path').join(real.tmpdir(), 'sc55a-tmp-'));
  const mocked = { ...real, tmpdir: () => own };
  return { ...mocked, default: mocked, __esModule: true };
});
afterAll(() => { fs.rmSync(os.tmpdir(), { recursive: true, force: true }); });

let dir = '';
let jpeg: Buffer;
const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(64, 1)]);
const allFiles = (d: string): string[] => (fs.existsSync(d) ? fs.readdirSync(d, { recursive: true }).map(String).filter((p) => fs.statSync(path.join(d, p)).isFile()) : []);
const tmpCount = () => allFiles(CONNECT_UPLOAD_TMP_DIR).length;

function appWith(over: Partial<CardPhotoDeps> = {}) {
  const calls: string[] = [];
  const deps: CardPhotoDeps = {
    sessionExists: async (id) => id === SESSION || id === OTHER,
    store: (p) => storeCapture(p, dir),
    extract: async (p) => { calls.push(p); expect(fs.existsSync(p)).toBe(true); return READ; },
    ...over,
  };
  const app = express();
  app.set('trust proxy', 1);
  app.use(createAliCardPhotoRouter('/api/ali', deps));
  return { app, calls };
}

let spies: jest.SpyInstance[] = [];
beforeAll(async () => { jpeg = await sharp({ create: { width: 600, height: 340, channels: 3, background: '#eee' } }).jpeg().toBuffer(); });
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc55a-uploads-'));
  spies = (['log', 'warn', 'error'] as const).map((k) => jest.spyOn(console, k).mockImplementation(() => undefined));
});
afterEach(() => { spies.forEach((s) => s.mockRestore()); fs.rmSync(dir, { recursive: true, force: true }); });

describe('POST /api/ali/session/:id/card-photo', () => {
  it('reads the card and answers only the fields Exchange takes, the unsure one flagged; the photo is gone afterward', async () => {
    const { app, calls } = appWith();
    const before = tmpCount();
    const r = await request(app).post(URL_FOR(SESSION)).attach('file', jpeg, 'card.jpg');
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.body).toEqual({ read: true, fields: {
      name: { value: 'Priya Nair', check: false },
      company: { value: 'Fabrikam Health', check: true }, email: { value: 'priya@fabrikam.example', check: false } } });
    expect(JSON.stringify(r.body)).not.toMatch(/972-555|confidence|Healthcare|1 Main|Director/);
    expect(calls).toHaveLength(1);
    expect(fs.existsSync(calls[0])).toBe(false);
    expect(allFiles(dir)).toEqual([]);
    expect(tmpCount()).toBe(before);
  });

  it('daily cap reached (or spend unknown): 200 with empty fields and read false, and nothing kept', async () => {
    const { app } = appWith({ extract: async () => emptyExtraction('daily_cap') });
    const r = await request(app).post(URL_FOR(SESSION)).attach('file', jpeg, 'card.jpg');
    expect(r.status).toBe(200);
    expect(r.body.read).toBe(false);
    expect(Object.values(r.body.fields)).toEqual(Array(3).fill({ value: null, check: false }));
    expect(allFiles(dir)).toEqual([]);
  });

  it('an unknown session answers 404 before the upload is read or the model called', async () => {
    const { app, calls } = appWith();
    const r = await request(app).post(URL_FOR('5e550000-0000-4000-8000-0000000000ff')).attach('file', jpeg, 'card.jpg');
    expect(r.status).toBe(404);
    expect(calls).toHaveLength(0);
    expect(allFiles(dir)).toEqual([]);
  });

  it('a voice recording is 415, a renamed text file is 415, and neither is kept', async () => {
    const { app, calls } = appWith();
    expect((await request(app).post(URL_FOR(SESSION)).attach('file', WEBM, 'card.jpg')).status).toBe(415);
    expect((await request(app).post(URL_FOR(SESSION)).attach('file', Buffer.from('hello there, not a photo'), 'card.jpg')).status).toBe(415);
    expect(calls).toHaveLength(0);
    expect(allFiles(dir)).toEqual([]);
  });

  it('no file is 400; a file over 25 MB is 413 with the temp area left as it was', async () => {
    const { app } = appWith();
    expect((await request(app).post(URL_FOR(SESSION)).field('x', '1')).status).toBe(400);
    const before = tmpCount();
    const big = Buffer.concat([jpeg, Buffer.alloc(25 * 1024 * 1024 + 10, 0)]);
    const r = await request(app).post(URL_FOR(SESSION)).attach('file', big, 'card.jpg');
    expect(r.status).toBe(413);
    expect(r.body.error).toBe('That photo is over 25 MB.');
    expect(tmpCount()).toBe(before);
  });

  it('an extractor failure is a plain 500, logged with its class, and the photo is still removed', async () => {
    const { app } = appWith({ extract: async () => { throw Object.assign(new Error('boom'), { name: 'UpstreamUnavailable' }); } });
    const r = await request(app).post(URL_FOR(SESSION)).attach('file', jpeg, 'card.jpg');
    expect(r.status).toBe(500);
    expect(r.body).toEqual({ error: 'That photo did not send. Type your details instead.' });
    expect(allFiles(dir)).toEqual([]);
    expect(spies[2].mock.calls.map((c) => String(c[0])).join('\n')).toContain('UpstreamUnavailable');
  });

  it(`the ${CARD_PHOTO_PER_SESSION + 1}th photo in 15 minutes from one IP and session is 429; another session on that IP is not`, async () => {
    const { app } = appWith({ extract: async () => emptyExtraction('daily_cap') });
    for (let i = 0; i < CARD_PHOTO_PER_SESSION; i += 1) expect((await request(app).post(URL_FOR(SESSION)).attach('file', jpeg, 'c.jpg')).status).toBe(200);
    expect((await request(app).post(URL_FOR(SESSION)).attach('file', jpeg, 'c.jpg')).status).toBe(429);
    expect((await request(app).post(URL_FOR(OTHER)).attach('file', jpeg, 'c.jpg')).status).toBe(200);
  });

  it(`at ${CARD_PHOTO_PER_IP_HOUR} photos an hour from one IP, new sessions are refused too`, async () => {
    const { app } = appWith({ sessionExists: async () => true, extract: async () => emptyExtraction('daily_cap') });
    const sid = (i: number) => `5e550000-0000-4000-8000-${String(100 + i).padStart(12, '0')}`;
    for (let i = 0; i < CARD_PHOTO_PER_IP_HOUR; i += 1) expect((await request(app).post(URL_FOR(sid(i))).attach('file', jpeg, 'c.jpg')).status).toBe(200);
    const r = await request(app).post(URL_FOR(sid(999))).attach('file', jpeg, 'c.jpg');
    expect(r.status).toBe(429);
    expect(r.body.error).toContain('type your details');
  });

  it('with the Synapse Connect flag off the route does not exist', async () => {
    const app = express();
    mountSynapseConnect(app, { publicRouter: createAliCardPhotoRouter('/api/ali', { sessionExists: async () => true, store: (p) => storeCapture(p, dir), extract: async () => READ }) }, false);
    app.use((_req, res) => { res.status(404).json({ error: 'Not found' }); });
    expect((await request(app).post(URL_FOR(SESSION)).attach('file', jpeg, 'c.jpg')).status).toBe(404);
  });
});

describe('publicFields', () => {
  it('read is false when the reader gave a reason or found nothing for Exchange', () => {
    expect(publicFields(READ).read).toBe(true);
    expect(publicFields({ ...READ, reason: 'unreadable' } as CardExtraction).read).toBe(false);
    const onlyPhone = { ...emptyExtraction('daily_cap'), reason: null, fields: { ...emptyExtraction('daily_cap').fields, phone: f('972-555-0199') } } as CardExtraction;
    expect(publicFields(onlyPhone).read).toBe(false);
  });
});
