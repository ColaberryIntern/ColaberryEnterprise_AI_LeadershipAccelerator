import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import request from 'supertest';
import sharp from 'sharp';
import {
  CONNECT_UPLOAD_MAX_BYTES, CONNECT_UPLOAD_TMP_DIR, UnsupportedCaptureError, captureUploadErrorStatus, connectTempPaths, connectUpload,
  sniffCapture, storeCapture,
} from '../connectUpload';

/** SC5.1: capture upload config. Content check, size cap, metadata stripped, temp copy always removed. */

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'connect-upload-test-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const tmpFile = (name: string, bytes: Buffer): string => {
  const p = path.join(dir, name);
  fs.writeFileSync(p, bytes);
  return p;
};

/** A 600 x 400 JPEG carrying EXIF with GPS tags and a camera make, as a phone photo would. */
async function photoWithGps(): Promise<Buffer> {
  return sharp({ create: { width: 600, height: 400, channels: 3, background: { r: 30, g: 60, b: 120 } } })
    .jpeg()
    .withExif({ IFD0: { Make: 'TestPhone', Model: 'Camera 1' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '32/1 47/1 0/1', GPSLongitudeRef: 'W', GPSLongitude: '96/1 48/1 0/1' } })
    .toBuffer();
}

describe('sniffCapture (by content, never by name)', () => {
  it('knows the photo formats', () => {
    expect(sniffCapture(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))?.kind).toBe('photo');
    expect(sniffCapture(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toMatchObject({ kind: 'photo', mime: 'image/png' });
    expect(sniffCapture(Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1'))).toMatchObject({ kind: 'photo', mime: 'image/webp' });
  });
  it('knows the recording formats the voice-memo router takes', () => {
    expect(sniffCapture(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0]))).toMatchObject({ kind: 'audio', ext: '.webm' });
    expect(sniffCapture(Buffer.from('OggS\0\x02', 'latin1'))).toMatchObject({ kind: 'audio', ext: '.ogg' });
    expect(sniffCapture(Buffer.from('\0\0\0\x20ftypM4A ', 'latin1'))).toMatchObject({ kind: 'audio', ext: '.m4a' });
    expect(sniffCapture(Buffer.from('ID3\x04\0', 'latin1'))).toMatchObject({ kind: 'audio', ext: '.mp3' });
    expect(sniffCapture(Buffer.from([0xff, 0xfb, 0x90, 0x00]))).toMatchObject({ kind: 'audio', ext: '.mp3' });
    expect(sniffCapture(Buffer.from([0xff, 0xf1, 0x50, 0x80]))).toMatchObject({ kind: 'audio', ext: '.aac' });
    expect(sniffCapture(Buffer.from('RIFF\0\0\0\0WAVEfmt ', 'latin1'))).toMatchObject({ kind: 'audio', ext: '.wav' });
  });
  it('refuses everything else: text, a PDF, an executable, an empty file', () => {
    expect(sniffCapture(Buffer.from('hello, this is a text file', 'utf8'))).toBeNull();
    expect(sniffCapture(Buffer.from('%PDF-1.7\n', 'latin1'))).toBeNull();
    expect(sniffCapture(Buffer.from('MZ\x90\0', 'latin1'))).toBeNull();
    expect(sniffCapture(Buffer.alloc(0))).toBeNull();
  });
});

describe('storeCapture', () => {
  it('a renamed non-image ("card.jpg" that is text) is refused, and the temp copy is removed', async () => {
    const tmp = tmpFile('card.jpg', Buffer.from('not really a photo at all', 'utf8'));
    await expect(storeCapture(tmp, path.join(dir, 'vol'))).rejects.toBeInstanceOf(UnsupportedCaptureError);
    expect(fs.existsSync(tmp)).toBe(false);
    expect(fs.existsSync(path.join(dir, 'vol', 'photos'))).toBe(false);
  });

  it('a stored photo carries no EXIF or GPS metadata (fixture has both), and is at most 2048 px', async () => {
    const input = await photoWithGps();
    expect((await sharp(input).metadata()).exif).toBeDefined(); // the fixture really carries EXIF
    const tmp = tmpFile('IMG_0001.jpg', input);
    const stored = await storeCapture(tmp, path.join(dir, 'vol'));
    expect(stored).toMatchObject({ kind: 'photo', mime: 'image/jpeg' });
    const meta = await sharp(stored.path).metadata();
    expect(meta.exif).toBeUndefined();
    expect(meta.icc).toBeUndefined();
    expect(fs.readFileSync(stored.path).includes(Buffer.from('TestPhone'))).toBe(false);
    expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBeLessThanOrEqual(2048);
    expect(fs.existsSync(tmp)).toBe(false);
  });

  it('a large photo is scaled down to 2048 px on the long side', async () => {
    const big = await sharp({ create: { width: 4000, height: 3000, channels: 3, background: '#888' } }).png().toBuffer();
    const stored = await storeCapture(tmpFile('big.png', big), path.join(dir, 'vol'));
    const meta = await sharp(stored.path).metadata();
    expect([meta.width, meta.height]).toEqual([2048, 1536]);
  });

  it('a voice note is stored as sent, in its own directory', async () => {
    const webm = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(64, 7)]);
    const stored = await storeCapture(tmpFile('note.bin', webm), path.join(dir, 'vol'));
    expect(stored).toMatchObject({ kind: 'audio', mime: 'audio/webm', bytes: webm.length });
    expect(path.basename(stored.path)).toBe('note.webm');
    expect(fs.readFileSync(stored.path).equals(webm)).toBe(true);
    const twice = await storeCapture(tmpFile('note2.bin', webm), path.join(dir, 'vol'));
    expect(path.dirname(twice.path)).not.toBe(path.dirname(stored.path)); // one directory per capture
  });

  it('a file that starts like a JPEG but is not one is refused as unreadable, and nothing is left on the volume', async () => {
    const tmp = tmpFile('broken.jpg', Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]));
    await expect(storeCapture(tmp, path.join(dir, 'vol'))).rejects.toThrow(/could not be read/);
    expect(fs.readdirSync(path.join(dir, 'vol', 'photos'))).toEqual([]);
    expect(fs.existsSync(tmp)).toBe(false);
  });

  it('storing the same photo twice makes two separate files (no overwrite)', async () => {
    const input = await photoWithGps();
    const a = await storeCapture(tmpFile('a.jpg', input), path.join(dir, 'vol'));
    const b = await storeCapture(tmpFile('b.jpg', input), path.join(dir, 'vol'));
    expect(a.path).not.toBe(b.path);
    expect(fs.existsSync(a.path) && fs.existsSync(b.path)).toBe(true);
  });
});

describe('connectUpload limits through a real multer route', () => {
  const app = express();
  let lastTemps: string[] = [];
  app.post('/capture', connectUpload.single('file'), (req, res) => {
    lastTemps = connectTempPaths(req);
    const size = req.file?.size ?? 0;
    for (const p of lastTemps) fs.rmSync(p, { force: true }); // the route's job; done here so the test leaves nothing
    res.json({ size });
  });
  app.use((err: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
    lastTemps = connectTempPaths(req);
    for (const p of lastTemps) fs.rmSync(p, { force: true });
    res.status(captureUploadErrorStatus(err) ?? 500).json({ error: 'refused' });
  });
  beforeEach(() => { lastTemps = []; });

  it('over the cap returns 413; multer tracked the partial temp file and the error path removed it', async () => {
    const res = await request(app).post('/capture').attach('file', Buffer.alloc(CONNECT_UPLOAD_MAX_BYTES + 1, 1), 'big.jpg');
    expect(res.status).toBe(413);
    expect(lastTemps).toHaveLength(1);
    expect(path.dirname(lastTemps[0])).toBe(CONNECT_UPLOAD_TMP_DIR);
    expect(fs.existsSync(lastTemps[0])).toBe(false);
  }, 30000);

  it('exactly at the cap is accepted by multer', async () => {
    const res = await request(app).post('/capture').attach('file', Buffer.alloc(CONNECT_UPLOAD_MAX_BYTES, 1), 'edge.jpg');
    expect(res.status).toBe(200);
    expect(res.body.size).toBe(CONNECT_UPLOAD_MAX_BYTES);
    expect(lastTemps).toHaveLength(1);
    expect(fs.existsSync(lastTemps[0])).toBe(false);
  }, 30000);

  it('maps errors to statuses: 415 for content we do not take, null for anything else', () => {
    expect(captureUploadErrorStatus(new UnsupportedCaptureError())).toBe(415);
    expect(captureUploadErrorStatus(new Error('disk full'))).toBeNull();
  });
});
