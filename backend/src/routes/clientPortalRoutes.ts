/**
 * Client side of the Enterprise Client Portal (EP1.1 onward): /api/portal/client/...
 *
 * `portal-status` is the one route that is not behind the per-client switch: the /ai-project page asks
 * it which page to draw, and it answers `{ enabled: false }` (never 404) for anyone whose company has
 * not been opened. Every other route added here goes behind requireParticipant + requireClientPortal,
 * which take the company from the session and answer 404 while the switch is off.
 */
import { Router, Request, Response, NextFunction } from 'express';
import { requireParticipant } from '../middlewares/participantAuth';
import { portalStatusFor } from '../services/clientPortal/clientPortalSwitch';
import { z } from 'zod';
import { requireClientPortal, requirePortalRole } from '../services/clientPortal/clientPortalAccess';
import { clientFilesScreen, clientUpload, clientDownload } from '../services/clientPortal/clientFilesView';
import { withPortalUpload, uploadFields, sendStoredFile } from './clientPortalUploadHandler';
import { clientHome } from '../services/clientPortal/clientHome';
import { clientProject } from '../services/clientPortal/clientMilestones';

const router = Router();

router.get('/api/portal/client/portal-status', requireParticipant, async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await portalStatusFor(req.participant!.sub));
  } catch (err) {
    next(err);
  }
});

// EP1.2: Home. Demo links inside are short-lived, so never cache.
router.get('/api/portal/client/home', requireParticipant, requireClientPortal, async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await clientHome(req.clientPortal!.orgId));
  } catch (err) {
    next(err);
  }
});

// EP1.3: Project and demo (client-visible milestones only; demo links are short-lived, so never cache).
router.get('/api/portal/client/project', requireParticipant, requireClientPortal, async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await clientProject(req.clientPortal!.orgId));
  } catch (err) {
    next(err);
  }
});

// EP1.5: Files and requests. Upload needs contributor or admin (a viewer reads and downloads only).
router.get('/api/portal/client/files', requireParticipant, requireClientPortal, async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await clientFilesScreen(req.clientPortal!.orgId));
  } catch (err) {
    next(err);
  }
});

router.post('/api/portal/client/files', requireParticipant, requireClientPortal, requirePortalRole('contributor'), withPortalUpload(async (req, file) => {
  const fields = uploadFields.parse(req.body || {});
  return clientUpload(req.clientPortal!.orgId, req.participant!.sub, fields.requestId ?? null, file);
}));

router.get('/api/portal/client/files/:fid/download', requireParticipant, requireClientPortal, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const fid = z.string().uuid().safeParse(req.params.fid);
    if (!fid.success) { res.status(400).json({ error: 'Invalid file id' }); return; }
    const file = await clientDownload(req.clientPortal!.orgId, fid.data);
    if (!file) { res.status(404).json({ error: 'File not found' }); return; }
    await sendStoredFile(res, file);
  } catch (err) {
    next(err);
  }
});

export default router;
