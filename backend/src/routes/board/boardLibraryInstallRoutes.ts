import { Router, type Request } from 'express';
import { z } from 'zod';
import { libraryAccessFor } from '../../services/library/libraryAccessService';
import { DEVICE_ID, downloadVersion, MAX_CHANGES, MAX_STATUS_IDS, pullReplacements, pullStatus, reportState } from '../../services/library/libraryInstalls';
import { LibraryRefused } from '../../services/library/libraryRead';
import { LibraryInvalid, LIBRARY_TYPES, type Audience } from '../../services/library/libraryTypes';
import { sendValidated } from '../campusRoutes';
import { handle, libraryContext, libraryLog } from './boardLibraryRoutes';

/**
 * Add to mine: the server's half (LB4.1, CC-20261201-hn2n; C10, C12, D11). Mounted in boardRoutes.ts after requireBoard
 * and BEFORE boardLibraryRoutes (whose last handler is the Library 404). Each route applies libraryContext itself (a
 * correlation id, then 503 LibraryUnavailable when a Library object is missing).
 *
 *   POST /api/board/library/installs/download   one live, approved version the person may see now (gate and audience
 *                                                checked again on this request), with its envelope and sha256; the grant
 *                                                is committed before the answer is sent
 *   POST /api/board/library/installs/state      what is installed now on one device: up to 100 changes (sign-in only;
 *                                                a pull or loss of access never blocks a report, and no content is sent)
 *   GET  /api/board/library/installs/status     ?device=&versions=a,b (up to 100): pulled / not_pulled / unknown, only for
 *                                                versions granted to this person and device (sign-in only); LB4.4: and
 *                                                for a pulled one, the version live now, only if they may see it (C8)
 *
 * After sign-in nothing here is 401 or 403 (C10): not allowed is 409 with an error class, hidden or missing is 404.
 * Logs: one JSON line per request with ids and counts, never item text, an email or the device id (safety rule 12).
 */
const router = Router();
const BASE = '/api/board/library/installs';
const Id = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const Device = z.string().regex(DEVICE_ID);

export const DownloadBody = z.object({ itemId: Id, versionId: Id, deviceId: Device }).strict();
export const DownloadOut = z.object({
  itemId: z.string(), versionId: z.string(), versionNumber: z.number().nullable(), type: z.enum(LIBRARY_TYPES), name: z.string(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/), envelope: z.string(),
}).strict();

export const StateBody = z.object({
  itemId: Id, deviceId: Device,
  changes: z.array(z.object({ changeId: Id, number: z.number().int().min(1).max(2_000_000_000), versionId: Id.nullable() }).strict()).max(MAX_CHANGES),
}).strict();
export const StateOut = z.object({ received: z.number().int().min(0) }).strict();

export const StatusQuery = z.object({ device: Device, versions: z.string().max(MAX_STATUS_IDS * 37) }).strict();
/** LB4.4: `replacements` names, for a pulled version only, the version live in its item now, if this person may see it. */
export const StatusOut = z.object({
  versions: z.record(z.string(), z.enum(['pulled', 'not_pulled', 'unknown'])),
  replacements: z.record(z.string(), z.object({ versionId: z.string(), versionNumber: z.number().nullable() }).strict()),
}).strict();

/** The audiences this person may see now, for the replacement only. A failed lookup names no replacement (and is logged). */
async function seeNow(who: NonNullable<Request['board']>, cid: string): Promise<Audience[]> {
  try {
    const access = await libraryAccessFor(who);
    return access.canUse ? access.audiences : [];
  } catch (err) {
    libraryLog('warn', 'board_library_install_status_access', cid, Date.now(), 'failure', {}, err instanceof Error ? err.name : 'UnknownError');
    return [];
  }
}

router.post(`${BASE}/download`, libraryContext, handle('board_library_download', async (req, res, ctx) => {
  const body = DownloadBody.safeParse(req.body);
  if (!body.success) throw new LibraryInvalid('download body');
  const access = await libraryAccessFor(req.board!); // checked again on every download
  if (!access.canUse) throw new LibraryRefused('LibraryClosed', 'The shared Library is not open to you yet.');
  const out = await downloadVersion({ email: req.board!.email, audiences: access.audiences, ...body.data });
  libraryLog('info', 'board_library_downloaded', ctx.cid, ctx.started, 'success', { item_id: out.itemId, version_id: out.versionId, bytes: out.envelope.length });
  sendValidated(res, DownloadOut, out, 'board_library_download');
}));

router.post(`${BASE}/state`, libraryContext, handle('board_library_install_state', async (req, res, ctx) => {
  const body = StateBody.safeParse(req.body);
  if (!body.success) throw new LibraryInvalid('state body');
  const out = await reportState({ email: req.board!.email, ...body.data });
  libraryLog('info', 'board_library_install_state', ctx.cid, ctx.started, 'success', { item_id: body.data.itemId.toLowerCase(), changes: out.received });
  sendValidated(res, StateOut, out, 'board_library_install_state');
}));

router.get(`${BASE}/status`, libraryContext, handle('board_library_install_status', async (req, res, ctx) => {
  const q = StatusQuery.safeParse(req.query);
  if (!q.success) throw new LibraryInvalid('status query');
  const ids = q.data.versions.split(',').map((s) => s.trim()).filter(Boolean);
  if (ids.length > MAX_STATUS_IDS || !ids.every((s) => Id.safeParse(s).success)) throw new LibraryInvalid('status versions');
  const versions = await pullStatus({ email: req.board!.email, deviceId: q.data.device, versionIds: ids });
  const pulled = Object.keys(versions).filter((v) => versions[v] === 'pulled');
  // LB4.4 (D11, C8, D2): only for versions pulled AND granted to this person and device, and only one they may see now.
  const replacements = pulled.length ? await pullReplacements(pulled, await seeNow(req.board!, ctx.cid)) : {};
  libraryLog('info', 'board_library_install_status', ctx.cid, ctx.started, 'success', { versions: ids.length,
    pulled: pulled.length, replacements: Object.keys(replacements).length });
  sendValidated(res, StatusOut, { versions, replacements }, 'board_library_install_status');
}));

export default router;
