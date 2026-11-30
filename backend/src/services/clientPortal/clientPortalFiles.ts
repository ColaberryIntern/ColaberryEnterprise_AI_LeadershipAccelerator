/**
 * Enterprise Client Portal file store (EP1.5): the only module that writes client_files rows and the
 * files behind them. Both the client's uploads and staff shares come through storePortalFile.
 *
 * Safety:
 *  - The BYTES must match the extension (portalBytesMatch); an empty file is refused.
 *  - Files live on the private uploads volume under portal/<org_id>/<uuid><ext>; the stored name is
 *    generated here, never taken from the upload, so a crafted name cannot escape the folder.
 *  - Per company: at most MAX_FILES_PER_ORG files and MAX_BYTES_PER_ORG bytes.
 *  - One upload at a time per company (in-process lock; the backend runs as a single instance).
 *  - Idempotent: the same bytes for the same request (or none) are one row (unique index on
 *    org_id + request + sha256); a repeat upload deletes its copy and returns the first row.
 * Failure modes: refusals are PortalFileRefused with an HTTP status; if the row insert fails the stored
 * file is removed, so there is never a file without a row. The temp upload is always deleted.
 */
import crypto from 'crypto';
import { createReadStream, promises as fs } from 'fs';
import path from 'path';
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { clientFilesDir } from '../enterpriseIntake/clientFileBytes';
import { portalBytesMatch, portalFileExt, PORTAL_MIME } from '../../config/clientPortalUpload';

export const MAX_FILES_PER_ORG = 200;
export const MAX_BYTES_PER_ORG = 2 * 1024 * 1024 * 1024;
const NIL_UUID = '00000000-0000-0000-0000-000000000000';

export class PortalFileRefused extends Error {
  readonly name = 'PortalFileRefused';
  readonly error_class = 'ValidationError';
  constructor(readonly code: string, message: string, readonly status = 400) { super(message); }
}

export interface StoreOptions {
  direction: 'from_client' | 'to_client';
  requestId: string | null;
  clientVisible: boolean;
  uploadedByEnrollmentId: string | null;
  uploadedByAdminId: string | null;
}
export interface StoredFile { id: string; originalName: string; size: number; mime: string; requestId: string | null; direction: string; clientVisible: boolean }

export const portalDir = (orgId: string): string => path.join(clientFilesDir(), 'portal', orgId);
export const storedPath = (orgId: string, storedName: string): string => path.join(portalDir(orgId), path.basename(storedName));

const one = async <T extends object>(sql: string, replacements: Record<string, unknown>): Promise<T | undefined> =>
  (await sequelize.query<T>(sql, { type: QueryTypes.SELECT, replacements }))[0];

function sha256(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    createReadStream(file).on('data', (d) => h.update(d)).on('error', reject).on('end', () => resolve(h.digest('hex')));
  });
}

async function readHead(file: string): Promise<Buffer> {
  const fh = await fs.open(file, 'r');
  try {
    const head = Buffer.alloc(4096);
    const { bytesRead } = await fh.read(head, 0, head.length, 0);
    return head.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

async function checkLimits(orgId: string, size: number): Promise<void> {
  const used = await one<{ n: string; bytes: string }>('SELECT COUNT(*) n, COALESCE(SUM(size_bytes), 0) bytes FROM client_files WHERE org_id = :orgId', { orgId });
  if (Number(used?.n ?? 0) >= MAX_FILES_PER_ORG) throw new PortalFileRefused('too_many', `Your company has reached ${MAX_FILES_PER_ORG} files. Ask your Colaberry team to archive some.`, 409);
  if (Number(used?.bytes ?? 0) + size > MAX_BYTES_PER_ORG) throw new PortalFileRefused('quota', 'Your company has reached its 2 GB file space.', 409);
}

const toStored = (r: Record<string, unknown>): StoredFile => ({
  id: r.id as string, originalName: r.original_name as string, size: Number(r.size_bytes), mime: r.mime as string,
  requestId: (r.request_id as string | null) ?? null, direction: r.direction as string, clientVisible: r.client_visible as boolean,
});

/**
 * Record the file; on a duplicate (same bytes, same side, same request) return the existing row instead.
 * direction is in the key (index client_files_dedupe_dir_uq) so a client upload never matches a staff share.
 */
async function insertRow(orgId: string, f: { storedName: string; name: string; size: number; mime: string; hash: string }, o: StoreOptions): Promise<{ created: boolean; row: Record<string, unknown> }> {
  const inserted = await one<Record<string, unknown>>(
    `INSERT INTO client_files (org_id, client_visible, request_id, direction, original_name, stored_name, mime, size_bytes, sha256, uploaded_by_enrollment_id, uploaded_by_admin_id)
     VALUES (:orgId, :visible, :requestId, :direction, :name, :storedName, :mime, :size, :hash, :enr, :adm)
     ON CONFLICT (org_id, direction, COALESCE(request_id, '${NIL_UUID}'::uuid), sha256) DO NOTHING RETURNING *`,
    { orgId, visible: o.clientVisible, requestId: o.requestId, direction: o.direction, name: f.name, storedName: f.storedName, mime: f.mime, size: f.size, hash: f.hash, enr: o.uploadedByEnrollmentId, adm: o.uploadedByAdminId },
  );
  if (inserted) return { created: true, row: inserted };
  const existing = await one<Record<string, unknown>>(
    `SELECT * FROM client_files WHERE org_id = :orgId AND direction = :direction AND COALESCE(request_id, '${NIL_UUID}'::uuid) = COALESCE(CAST(:requestId AS uuid), '${NIL_UUID}'::uuid) AND sha256 = :hash`,
    { orgId, direction: o.direction, requestId: o.requestId, hash: f.hash },
  );
  if (!existing) throw new PortalFileRefused('conflict', 'That file could not be saved. Please try again.', 409);
  return { created: false, row: existing };
}

const storing = new Set<string>();

/** Accept one upload from multer's temp path. Always removes the temp file. */
export async function storePortalFile(orgId: string, upload: { tmpPath: string; originalName: string; size: number }, o: StoreOptions): Promise<{ created: boolean; file: StoredFile }> {
  try {
    if (storing.has(orgId)) throw new PortalFileRefused('busy', 'One file at a time, please. Try again in a moment.', 409);
    storing.add(orgId);
    try {
      const ext = portalFileExt(upload.originalName);
      if (!ext) throw new PortalFileRefused('type', 'That file type is not accepted.');
      const head = await readHead(upload.tmpPath);
      if (head.length === 0) throw new PortalFileRefused('empty', 'That file is empty.');
      if (!portalBytesMatch(ext, head)) throw new PortalFileRefused('type', 'That file is not the type its name says.');
      await checkLimits(orgId, upload.size);
      const hash = await sha256(upload.tmpPath);
      const storedName = `${crypto.randomUUID()}${ext}`;
      await fs.mkdir(portalDir(orgId), { recursive: true });
      const dest = storedPath(orgId, storedName);
      await fs.copyFile(upload.tmpPath, dest); // copy + unlink: temp dir and uploads volume are different filesystems
      const name = path.basename(upload.originalName).replace(/[^\w .()-]/g, '_').slice(0, 150) || `file${ext}`;
      let result: { created: boolean; row: Record<string, unknown> };
      try {
        result = await insertRow(orgId, { storedName, name, size: upload.size, mime: PORTAL_MIME[ext], hash }, o);
      } catch (err) {
        await fs.unlink(dest).catch(() => undefined); // no stored file without a row pointing at it
        throw err;
      }
      if (!result.created) await fs.unlink(dest).catch(() => undefined); // duplicate: keep the first copy only
      return { created: result.created, file: toStored(result.row) };
    } finally {
      storing.delete(orgId);
    }
  } finally {
    await fs.unlink(upload.tmpPath).catch(() => undefined);
  }
}
