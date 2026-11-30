/**
 * One upload handler for every Enterprise Client Portal file route (EP1.5), client and staff.
 * Runs multer (single field "file"), turns its errors into JSON 400 / 413 instead of an HTML page, maps a
 * PortalFileRefused to its status, answers 201 for a new file and 200 for a duplicate, and ALWAYS deletes
 * every temp path multer was told to write (even an aborted, too-large upload). Anything unexpected goes to
 * the error handler as a 500. Auth middleware runs before this, so an unauthorized caller never uploads.
 */
import { promises as fs } from 'fs';
import type { Request, Response, NextFunction, RequestHandler } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { clientPortalUpload, portalTempPaths, UnsupportedPortalFileError } from '../config/clientPortalUpload';
import { PortalFileRefused } from '../services/clientPortal/clientPortalFiles';

export type UploadedFile = { tmpPath: string; originalName: string; size: number };
type Handler = (req: Request, file: UploadedFile) => Promise<{ created: boolean; file: unknown }>;

/** Multipart text fields, validated: an optional request id and an optional "client sees it" flag. */
export const uploadFields = z.object({
  requestId: z.string().uuid().optional(),
  clientVisible: z.enum(['true', 'false']).optional(),
}).strict();

function refuse(res: Response, err: unknown): boolean {
  if (err instanceof multer.MulterError) {
    const big = err.code === 'LIMIT_FILE_SIZE';
    res.status(big ? 413 : 400).json({ error: big ? 'Each file must be 25 MB or smaller.' : 'Send one file at a time.', code: big ? 'too_large' : 'bad_upload' });
    return true;
  }
  if (err instanceof UnsupportedPortalFileError) { res.status(400).json({ error: err.message, code: 'type' }); return true; }
  if (err instanceof z.ZodError) { res.status(400).json({ error: 'Invalid upload fields', issues: err.issues }); return true; }
  if (err instanceof PortalFileRefused) { res.status(err.status).json({ error: err.message, code: err.code }); return true; }
  // Our refusal classes (unknown client 404, no business account 409, ...) carry a 4xx status; pass it through.
  const status = err && typeof err === 'object' ? (err as { status?: unknown }).status : undefined;
  if (typeof status === 'number' && status >= 400 && status < 500) { res.status(status).json({ error: (err as Error).message }); return true; }
  return false;
}

export function withPortalUpload(handler: Handler): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    clientPortalUpload.single('file')(req, res, async (err: unknown) => {
      try {
        if (err) throw err;
        const f = (req as Request & { file?: Express.Multer.File }).file;
        if (!f) { res.status(400).json({ error: 'Choose a file to upload.', code: 'no_file' }); return; }
        const result = await handler(req, { tmpPath: f.path, originalName: f.originalname, size: f.size });
        res.status(result.created ? 201 : 200).json(result);
      } catch (e) {
        if (!refuse(res, e)) next(e);
      } finally {
        await Promise.all(portalTempPaths(req).map((p) => fs.unlink(p).catch(() => undefined))); // temp copies only
      }
    });
  };
}

/** Stream a stored file as a download. 404 when the row exists but the bytes are gone (logged). */
export async function sendStoredFile(res: Response, file: { path: string; name: string; mime: string }): Promise<void> {
  try {
    await fs.access(file.path);
  } catch {
    console.error(JSON.stringify({ level: 'error', service: 'client-portal', event: 'portal_file_missing_on_disk', outcome: 'failure', error_class: 'NotFound', context: { name: file.name } }));
    res.status(404).json({ error: 'File not found' });
    return;
  }
  res.set({ 'Content-Type': file.mime, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' });
  res.attachment(file.name);
  res.sendFile(file.path);
}
