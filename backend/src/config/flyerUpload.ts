import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import multer from 'multer';
import sharp from 'sharp';
import { UnsupportedCaptureError, connectUploadDir, sniffCapture } from './connectUpload';

/**
 * Upload and private storage for flyer drop photos (FJ1). Same approach as the Synapse Connect card photo
 * (connectUpload.ts): disk temp storage, content sniffed (JPEG, PNG or WebP only, whatever the name or browser type
 * says), then re-encoded by sharp (orientation applied, at most 2048 px, JPEG). sharp writes no input metadata unless
 * asked, so EXIF, GPS and camera data never reach the volume. The temp file is ALWAYS deleted.
 *
 * Stored under the private Synapse Connect uploads volume (CONNECT_UPLOAD_DIR, /app/uploads/synapse-connect) in
 * flyer/<32 hex>.jpg. Nothing serves that directory statically; the only reader is the admin photo route.
 *
 * Cap: 8 MB (a phone camera photo). nginx raises exactly the drop path to 9m (nginx.conf, pinned by
 * nginxUploadLimits.contract.test.ts). Over the cap is multer's LIMIT_FILE_SIZE (413); not a photo is 415.
 */
export const FLYER_PHOTO_MAX_BYTES = 8 * 1024 * 1024;
export const FLYER_PHOTO_MAX_EDGE = 2048;
export const FLYER_UPLOAD_TMP_DIR = path.join(os.tmpdir(), 'flyer-drop-uploads');
export const FLYER_PHOTO_REF = /^flyer\/[0-9a-f]{32}\.jpg$/;

interface TrackedRequest { flyerTempPaths?: string[] }
/** Every temp path multer was told to write, even when it aborted (too large), so none is left behind. */
export const flyerTempPaths = (req: unknown): string[] => [...((req as TrackedRequest).flyerTempPaths ?? [])];

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdir(FLYER_UPLOAD_TMP_DIR, { recursive: true }, (err) => cb(err ?? null, FLYER_UPLOAD_TMP_DIR));
  },
  filename: (req, _file, cb) => {
    const name = `${crypto.randomUUID()}.upload`;
    ((req as unknown as TrackedRequest).flyerTempPaths ??= []).push(path.join(FLYER_UPLOAD_TMP_DIR, name));
    cb(null, name);
  },
});

/** One file, field "photo", plus the drop's text fields. +1 byte: busboy refuses a file whose size EQUALS its limit. */
export const flyerUpload = multer({ storage, limits: { fileSize: FLYER_PHOTO_MAX_BYTES + 1, files: 1, fields: 8, fieldSize: 1024 } });

/** The absolute path of a stored photo. Throws on anything that is not a photo reference this module wrote. */
export function flyerPhotoPath(ref: string, dir: string = connectUploadDir()): string {
  if (!FLYER_PHOTO_REF.test(ref)) throw new UnsupportedCaptureError('Not a flyer photo reference.');
  return path.join(dir, ref);
}

async function readHead(file: string): Promise<Buffer> {
  const fh = await fs.promises.open(file, 'r');
  try {
    const buf = Buffer.alloc(16);
    const { bytesRead } = await fh.read(buf, 0, 16, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

/** Check a temp upload by content and store it re-encoded. Returns the photo reference. Throws UnsupportedCaptureError. */
export async function storeFlyerPhoto(tempPath: string, dir: string = connectUploadDir()): Promise<string> {
  try {
    if (sniffCapture(await readHead(tempPath))?.kind !== 'photo') throw new UnsupportedCaptureError('Send a photo (JPEG, PNG or WebP).');
    const ref = `flyer/${crypto.randomBytes(16).toString('hex')}.jpg`;
    const dest = flyerPhotoPath(ref, dir);
    await fs.promises.mkdir(path.dirname(dest), { recursive: true });
    try {
      await sharp(tempPath)
        .rotate()
        .resize(FLYER_PHOTO_MAX_EDGE, FLYER_PHOTO_MAX_EDGE, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 82 })
        .toFile(dest);
    } catch (err) {
      await fs.promises.rm(dest, { force: true });
      throw new UnsupportedCaptureError(`This photo could not be read (${(err as Error)?.name || 'Error'}).`);
    }
    return ref;
  } finally {
    await fs.promises.rm(tempPath, { force: true });
  }
}
