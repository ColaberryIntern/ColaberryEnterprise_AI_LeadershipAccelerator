/**
 * Staff side of client files (EP1.5): see every file for the company (the client's uploads and ours),
 * share a file with the client, show or hide a file, and download. A shared file is internal unless staff
 * tick "client sees it", the same rule as every other portal record. Every lookup is scoped to the company,
 * so a file id from another company is 404.
 */
import type { Model } from 'sequelize';
import { ClientFile, ClientRequest } from '../../models';
import { staffRead } from './clientPortalReads';
import { storePortalFile, storedPath, PortalFileRefused, type StoredFile } from './clientPortalFiles';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const v = (m: Model, k: string) => m.get(k) as never;

export interface StaffFile {
  id: string; name: string; size: number; mime: string; direction: string; requestId: string | null; clientVisible: boolean; uploadedAt: string; byClient: boolean;
}

const toStaff = (f: Model): StaffFile => ({
  id: v(f, 'id'), name: v(f, 'original_name'), size: Number(v(f, 'size_bytes')), mime: v(f, 'mime'), direction: v(f, 'direction'),
  requestId: v(f, 'request_id'), clientVisible: v(f, 'client_visible'), uploadedAt: new Date(v(f, 'created_at')).toISOString(),
  byClient: v(f, 'direction') === 'from_client',
});

export async function listFiles(orgId: string): Promise<StaffFile[]> {
  return (await staffRead(ClientFile, orgId, {}, { order: [['created_at', 'DESC']] })).map(toStaff);
}

async function companyFile(orgId: string, fileId: string): Promise<Model> {
  const f = await ClientFile.findOne({ where: { id: fileId, org_id: orgId } });
  if (!f) throw new PortalFileRefused('not_found', 'File not found', 404);
  return f;
}

export async function setFileVisibility(orgId: string, fileId: string, clientVisible: boolean): Promise<StaffFile> {
  const f = await companyFile(orgId, fileId);
  await f.update({ client_visible: clientVisible, updated_at: new Date() });
  return toStaff(f);
}

export async function staffDownload(orgId: string, fileId: string): Promise<{ path: string; name: string; mime: string }> {
  const f = await companyFile(orgId, fileId);
  return { path: storedPath(orgId, v(f, 'stored_name')), name: v(f, 'original_name'), mime: v(f, 'mime') };
}

/** Staff share a file with the client (internal unless clientVisible), optionally against one of the company's requests. */
export async function staffShare(
  orgId: string, adminId: string | null, upload: { tmpPath: string; originalName: string; size: number },
  opts: { requestId: string | null; clientVisible: boolean },
): Promise<{ created: boolean; file: StoredFile }> {
  if (opts.requestId && !(await ClientRequest.findOne({ where: { id: opts.requestId, org_id: orgId } }))) {
    throw new PortalFileRefused('not_found', 'Request not found', 404);
  }
  return storePortalFile(orgId, upload, {
    direction: 'to_client', requestId: opts.requestId, clientVisible: opts.clientVisible, uploadedByEnrollmentId: null,
    uploadedByAdminId: adminId && UUID.test(adminId) ? adminId : null,
  });
}
