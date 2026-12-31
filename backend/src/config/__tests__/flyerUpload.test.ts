import fs from 'fs';
import os from 'os';
import path from 'path';
import sharp from 'sharp';
import { FLYER_PHOTO_REF, flyerPhotoPath, storeFlyerPhoto } from '../flyerUpload';

/** FJ1 drop photos: content-checked, re-encoded without metadata, stored only under flyer/<hex>.jpg, temp always removed. */
let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flyer-upload-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const temp = (buf: Buffer): string => {
  const p = path.join(dir, `${Math.random().toString(16).slice(2)}.upload`);
  fs.writeFileSync(p, buf);
  return p;
};

describe('storeFlyerPhoto', () => {
  it('re-encodes a photo to JPEG with no EXIF, under a flyer/<hex>.jpg reference, and removes the temp file', async () => {
    const withExif = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#aa3311' } })
      .withMetadata({ exif: { IFD0: { Copyright: 'test-owner', ImageDescription: 'fake gps note' } } }).jpeg().toBuffer();
    expect((await sharp(withExif).metadata()).exif).toBeDefined();
    const t = temp(withExif);
    const ref = await storeFlyerPhoto(t, dir);
    expect(ref).toMatch(FLYER_PHOTO_REF);
    expect(fs.existsSync(t)).toBe(false);
    const meta = await sharp(flyerPhotoPath(ref, dir)).metadata();
    expect(meta.format).toBe('jpeg');
    expect(meta.exif).toBeUndefined();
  });

  it('takes a PNG and stores it as JPEG; two uploads never share a reference', async () => {
    const png = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#ffffff' } }).png().toBuffer();
    const a = await storeFlyerPhoto(temp(png), dir);
    const b = await storeFlyerPhoto(temp(png), dir);
    expect(a).not.toBe(b);
    expect((await sharp(flyerPhotoPath(a, dir)).metadata()).format).toBe('jpeg');
  });

  it('refuses a file that is not a photo (by content, whatever the name) and still removes the temp file', async () => {
    const t = temp(Buffer.from('%PDF-1.4 hello'));
    await expect(storeFlyerPhoto(t, dir)).rejects.toMatchObject({ name: 'UnsupportedCaptureError' });
    expect(fs.existsSync(t)).toBe(false);
    expect(fs.existsSync(path.join(dir, 'flyer'))).toBe(false);
  });

  it('refuses a truncated JPEG that only looks like one, leaving no stored file', async () => {
    const t = temp(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]));
    await expect(storeFlyerPhoto(t, dir)).rejects.toMatchObject({ name: 'UnsupportedCaptureError' });
    expect(fs.existsSync(path.join(dir, 'flyer')) ? fs.readdirSync(path.join(dir, 'flyer')) : []).toEqual([]);
  });
});

describe('flyerPhotoPath', () => {
  it.each(['../etc/passwd', 'flyer/../../x.jpg', 'photos/0123456789abcdef0123456789abcdef.jpg', `flyer/${'a'.repeat(31)}.jpg`, ''])(
    'refuses %p (only references this module wrote resolve to a file)', (ref) => {
      expect(() => flyerPhotoPath(ref, dir)).toThrow();
    });
});
