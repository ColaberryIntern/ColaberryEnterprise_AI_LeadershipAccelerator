/**
 * The client's Files and requests screen (EP1.5): what we need from them (requests, with any files they
 * already sent), the files we shared with them, and their other uploads. Reads only through the wall.
 *
 * A client upload is client-visible (it is theirs). When it answers an open request, the request moves to
 * "submitted" (sent, waiting on us). The request must be one of this company's visible requests, so a
 * client can never attach a file to another company's request or to an internal one.
 */
import { promises as fsp } from 'fs';
import type { Model } from 'sequelize';
import { ClientRequest, ClientFile } from '../../models';
import { clientRead, clientFindOne, markRequestSubmitted } from './clientPortalReads';
import { storePortalFile, PortalFileRefused, storedPath, type StoredFile } from './clientPortalFiles';

const v = (m: Model, k: string) => m.get(k) as never;

export interface ClientFileView { id: string; name: string; size: number; mime: string; uploadedAt: string; fromUs: boolean }
export interface ClientFilesScreen {
  requests: Array<{ id: string; title: string; detail: string | null; ownerName: string | null; dueOn: string | null; status: string; files: ClientFileView[] }>;
  shared: ClientFileView[];
  uploads: ClientFileView[];
}

const fileView = (f: Model): ClientFileView => ({
  id: v(f, 'id'), name: v(f, 'original_name'), size: Number(v(f, 'size_bytes')), mime: v(f, 'mime'),
  uploadedAt: new Date(v(f, 'created_at')).toISOString(), fromUs: v(f, 'direction') === 'to_client',
});

export async function clientFilesScreen(orgId: string): Promise<ClientFilesScreen> {
  const [requests, files] = await Promise.all([
    clientRead(ClientRequest, orgId, {}, { order: [['status', 'ASC'], ['due_on', 'ASC NULLS LAST'], ['created_at', 'ASC']] }),
    clientRead(ClientFile, orgId, {}, { order: [['created_at', 'DESC']] }),
  ]);
  const byRequest = new Map<string, ClientFileView[]>();
  for (const f of files) {
    const rid = v(f, 'request_id') as string | null;
    if (rid) byRequest.set(rid, [...(byRequest.get(rid) || []), fileView(f)]);
  }
  return {
    requests: requests.map((r) => ({
      id: v(r, 'id'), title: v(r, 'title'), detail: v(r, 'detail'), ownerName: v(r, 'owner_name'), dueOn: v(r, 'due_on'), status: v(r, 'status'),
      files: byRequest.get(v(r, 'id')) || [],
    })),
    shared: files.filter((f) => !v(f, 'request_id') && v(f, 'direction') === 'to_client').map(fileView),
    uploads: files.filter((f) => !v(f, 'request_id') && v(f, 'direction') === 'from_client').map(fileView),
  };
}

/** What a client is told about their own upload: never visibility, direction or any internal field. */
export interface ClientUploadView { id: string; name: string; size: number; mime: string }
const uploadView = (f: StoredFile): ClientUploadView => ({ id: f.id, name: f.originalName, size: f.size, mime: f.mime });

/**
 * A client upload, optionally answering one of their visible requests. 404 for any other request id.
 * If the same bytes match an earlier upload that staff have since hidden, the upload is refused (409) and the
 * request is NOT marked sent: the wall holds even for a duplicate (EP1.5 verifier finding). Only a
 * client-safe view ever leaves.
 */
export async function clientUpload(
  orgId: string, enrollmentId: string, requestId: string | null, upload: { tmpPath: string; originalName: string; size: number },
): Promise<{ created: boolean; file: ClientUploadView }> {
  if (requestId && !(await clientFindOne(ClientRequest, orgId, { id: requestId }))) {
    await fsp.unlink(upload.tmpPath).catch(() => undefined); // the refused upload's temp copy
    throw new PortalFileRefused('not_found', 'That request was not found.', 404);
  }
  const result = await storePortalFile(orgId, upload, {
    direction: 'from_client', requestId, clientVisible: true, uploadedByEnrollmentId: enrollmentId, uploadedByAdminId: null,
  });
  if (!result.file.clientVisible) {
    throw new PortalFileRefused('already_received', 'We already have this file. Your Colaberry team will follow up if anything else is needed.', 409);
  }
  if (requestId) await markRequestSubmitted(orgId, requestId);
  return { created: result.created, file: uploadView(result.file) };
}

/** The file a client may download: their company's, client-visible. null otherwise (the route answers 404). */
export async function clientDownload(orgId: string, fileId: string): Promise<{ path: string; name: string; mime: string } | null> {
  const f = await clientFindOne(ClientFile, orgId, { id: fileId });
  return f ? { path: storedPath(orgId, v(f, 'stored_name')), name: v(f, 'original_name'), mime: v(f, 'mime') } : null;
}
