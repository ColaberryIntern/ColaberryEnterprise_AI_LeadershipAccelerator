/**
 * Multer config and storage for Synapse Connect captures (SC5.1, R0_DESIGN_NOTE.md section 6): a photo of someone's
 * business card, or a short voice note, sent by Ali from /ali/connect to POST /api/admin/connect/captures.
 *
 * - Checked by CONTENT, not by name or the browser's type: the first bytes must be a JPEG, PNG or WebP photo, or a
 *   WebM, Ogg, MP4/M4A, MP3, WAV or AAC recording (the formats the voice-memo router takes). A renamed file is refused.
 * - 25 MB each (whisper-1's per-file limit), one file per request. nginx raises exactly the capture path to 26m (the
 *   cap plus room for the multipart envelope); nginxUploadLimits.contract.test.ts pins it.
 * - Disk storage into the OS temp directory, so a 25 MB file is never held in the heap. storeCapture moves an accepted
 *   file to the uploads volume and ALWAYS deletes the temp copy.
 * - A photo is re-encoded (sharp, orientation applied, at most 2048 px on the long side, JPEG). sharp writes no input
 *   metadata unless asked, so no EXIF, GPS or camera data is stored. Audio is stored as sent, each in its own
 *   directory, because the transcriber writes speech.mp3 next to its input.
 * - Retention (enforced by the clean-up job in SC7.7a): photos 90 days; audio until the transcript is confirmed.
 *
 * Failure modes handled: wrong content (415), over the cap (413, multer's LIMIT_FILE_SIZE), a photo sharp cannot
 * decode (415), a full or unwritable volume (throws; the route logs it as a 500). Not handled here: who may upload
 * (the route's auth) and reading the card (SC5.2).
 */
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import multer from 'multer';
import sharp from 'sharp';

export const CONNECT_UPLOAD_MAX_BYTES = 25 * 1024 * 1024;
export const CONNECT_PHOTO_MAX_EDGE = 2048;
export const CONNECT_PHOTO_RETENTION_DAYS = 90;
export const CONNECT_UPLOAD_TMP_DIR = path.join(os.tmpdir(), 'synapse-connect-captures');
export const connectUploadDir = (): string => process.env.CONNECT_UPLOAD_DIR || path.resolve('/app/uploads/synapse-connect');

export type CaptureKind = 'photo' | 'audio';
export interface SniffedCapture { kind: CaptureKind; ext: string; mime: string }

export class UnsupportedCaptureError extends Error {
  error_class = 'ValidationError';
  constructor(reason = 'This file is not a photo or a voice recording we can read.') {
    super(reason);
    this.name = 'UnsupportedCaptureError';
  }
}

const at = (head: Buffer, offset: number, ascii: string): boolean =>
  head.length >= offset + ascii.length && head.subarray(offset, offset + ascii.length).toString('latin1') === ascii;

/** What the first bytes are (magic numbers), or null. Pure. Reads at most the first 16 bytes. */
export function sniffCapture(head: Buffer): SniffedCapture | null {
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return { kind: 'photo', ext: '.jpg', mime: 'image/jpeg' };
  if (head.length >= 8 && head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { kind: 'photo', ext: '.png', mime: 'image/png' };
  if (at(head, 0, 'RIFF') && at(head, 8, 'WEBP')) return { kind: 'photo', ext: '.webp', mime: 'image/webp' };
  if (at(head, 0, 'RIFF') && at(head, 8, 'WAVE')) return { kind: 'audio', ext: '.wav', mime: 'audio/wav' };
  if (head.length >= 4 && head.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return { kind: 'audio', ext: '.webm', mime: 'audio/webm' };
  if (at(head, 0, 'OggS')) return { kind: 'audio', ext: '.ogg', mime: 'audio/ogg' };
  if (at(head, 4, 'ftyp')) return { kind: 'audio', ext: '.m4a', mime: 'audio/mp4' };
  if (at(head, 0, 'ID3')) return { kind: 'audio', ext: '.mp3', mime: 'audio/mpeg' };
  if (head.length >= 2 && head[0] === 0xff && (head[1] & 0xf6) === 0xf0) return { kind: 'audio', ext: '.aac', mime: 'audio/aac' };
  if (head.length >= 2 && head[0] === 0xff && (head[1] & 0xe0) === 0xe0) return { kind: 'audio', ext: '.mp3', mime: 'audio/mpeg' };
  return null;
}

/** The HTTP status for an upload error: 413 over the cap, 415 not a readable photo or recording, else null. */
export function captureUploadErrorStatus(err: unknown): 413 | 415 | null {
  if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') return 413;
  if (err instanceof UnsupportedCaptureError) return 415;
  return null;
}

interface TrackedRequest { connectTempPaths?: string[] }
/** Every temp path multer was told to write, even when it aborted (too large), so none is left behind. */
export const connectTempPaths = (req: unknown): string[] => [...((req as TrackedRequest).connectTempPaths ?? [])];

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdir(CONNECT_UPLOAD_TMP_DIR, { recursive: true }, (err) => cb(err ?? null, CONNECT_UPLOAD_TMP_DIR));
  },
  filename: (req, _file, cb) => {
    const name = `${crypto.randomUUID()}.upload`;
    ((req as unknown as TrackedRequest).connectTempPaths ??= []).push(path.join(CONNECT_UPLOAD_TMP_DIR, name));
    cb(null, name);
  },
});

/**
 * One file, field "file". No name or type filter here on purpose: storeCapture decides by content.
 * fileSize is the cap plus one byte because busboy refuses a file whose size EQUALS its limit: so exactly 25 MB is
 * accepted and one byte more is the 413 (both pinned in connectUpload.test.ts).
 */
export const connectUpload = multer({ storage, limits: { fileSize: CONNECT_UPLOAD_MAX_BYTES + 1, files: 1, fields: 5 } });

export interface StoredCapture { kind: CaptureKind; path: string; bytes: number; mime: string }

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

/**
 * Check a temp upload by content and move it to the uploads volume (a photo re-encoded without metadata). The temp
 * file is deleted whatever happens. Throws UnsupportedCaptureError for content we do not take.
 */
export async function storeCapture(tempPath: string, dir: string = connectUploadDir()): Promise<StoredCapture> {
  try {
    const sniffed = sniffCapture(await readHead(tempPath));
    if (!sniffed) throw new UnsupportedCaptureError();
    const id = crypto.randomUUID();
    if (sniffed.kind === 'photo') {
      const dest = path.join(dir, 'photos', `${id}.jpg`);
      await fs.promises.mkdir(path.dirname(dest), { recursive: true });
      try {
        await sharp(tempPath)
          .rotate()
          .resize(CONNECT_PHOTO_MAX_EDGE, CONNECT_PHOTO_MAX_EDGE, { fit: 'inside', withoutEnlargement: true })
          .jpeg({ quality: 85 })
          .toFile(dest);
      } catch (err) {
        await fs.promises.rm(dest, { force: true });
        throw new UnsupportedCaptureError(`This photo could not be read (${(err as Error)?.name || 'Error'}).`);
      }
      return { kind: 'photo', path: dest, bytes: (await fs.promises.stat(dest)).size, mime: 'image/jpeg' };
    }
    const dest = path.join(dir, 'audio', id, `note${sniffed.ext}`);
    await fs.promises.mkdir(path.dirname(dest), { recursive: true });
    await fs.promises.copyFile(tempPath, dest); // copy, not rename: the temp dir and the volume are different devices
    return { kind: 'audio', path: dest, bytes: (await fs.promises.stat(dest)).size, mime: sniffed.mime };
  } finally {
    await fs.promises.rm(tempPath, { force: true });
  }
}
