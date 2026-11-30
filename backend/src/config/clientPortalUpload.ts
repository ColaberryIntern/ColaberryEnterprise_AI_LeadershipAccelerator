/**
 * Multer config and byte checks for Enterprise Client Portal files (EP1.5): the client's uploads for a
 * "needed from you" request and the files staff share with them.
 *
 * Types: the intake's PDF, Word, PowerPoint and text, plus what clients actually send for a pilot
 * (pay applications and job lists as Excel or CSV, screenshots as PNG or JPEG). 25 MB each, one file per
 * request; nginx raises exactly the two upload paths to 26m (multer cap + 1m for the multipart envelope).
 * The filter here is by extension only; portalBytesMatch then checks the BYTES, because an upload must
 * not trust a name. Disk storage into the OS temp directory, so a 25 MB file is never held in the heap;
 * the service moves an accepted file to the uploads volume and always deletes the temp copy.
 */
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import multer from 'multer';
import { bytesMatch } from '../services/enterpriseIntake/clientFileBytes';

export const PORTAL_FILE_MAX_BYTES = 25 * 1024 * 1024;
export const PORTAL_FILE_EXTENSIONS = ['.pdf', '.docx', '.pptx', '.xlsx', '.txt', '.csv', '.png', '.jpg', '.jpeg'] as const;
export type PortalFileExt = (typeof PORTAL_FILE_EXTENSIONS)[number];
export const PORTAL_FILE_TMP_DIR = path.join(os.tmpdir(), 'client-portal-uploads');

export const PORTAL_MIME: Record<PortalFileExt, string> = {
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.txt': 'text/plain',
  '.csv': 'text/csv',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
};

export class UnsupportedPortalFileError extends Error {
  error_class = 'ValidationError';
  constructor(name: string) {
    super(`"${String(name).slice(0, 120)}" is not a file type we accept (PDF, Word, PowerPoint, Excel, CSV, text, PNG or JPEG).`);
    this.name = 'UnsupportedPortalFileError';
  }
}

export function portalFileExt(name: string): PortalFileExt | null {
  const ext = path.extname(String(name || '')).toLowerCase();
  return (PORTAL_FILE_EXTENSIONS as readonly string[]).includes(ext) ? (ext as PortalFileExt) : null;
}

/** True when the first bytes are what the extension claims (magic numbers; UTF-8 without NUL for text). */
export function portalBytesMatch(ext: PortalFileExt, head: Buffer): boolean {
  if (ext === '.pdf' || ext === '.docx' || ext === '.pptx' || ext === '.txt') return bytesMatch(ext, head);
  if (ext === '.xlsx') return bytesMatch('.docx', head); // same zip container signature
  if (ext === '.csv') return bytesMatch('.txt', head);
  if (ext === '.png') return head.length >= 8 && head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  return head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff; // .jpg / .jpeg
}

interface TrackedRequest { portalTempPaths?: string[] }
/** Every temp path multer was told to write, even when it aborted (too large), so none is left behind. */
export const portalTempPaths = (req: unknown): string[] => [...((req as TrackedRequest).portalTempPaths ?? [])];

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdir(PORTAL_FILE_TMP_DIR, { recursive: true }, (err) => cb(err ?? null, PORTAL_FILE_TMP_DIR));
  },
  filename: (req, file, cb) => {
    const name = `${crypto.randomUUID()}${portalFileExt(file.originalname) ?? ''}`;
    ((req as unknown as TrackedRequest).portalTempPaths ??= []).push(path.join(PORTAL_FILE_TMP_DIR, name));
    cb(null, name);
  },
});

export const clientPortalUpload = multer({
  storage,
  limits: { fileSize: PORTAL_FILE_MAX_BYTES, files: 1, fields: 5 },
  fileFilter: (_req, file, cb) => {
    if (portalFileExt(file.originalname)) cb(null, true);
    else cb(new UnsupportedPortalFileError(file.originalname || 'file'));
  },
});
